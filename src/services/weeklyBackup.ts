import cron from "node-cron";
import mongoose from "mongoose";
import { isBackupDue, sameCluster, databaseOf } from "../lib/backupSchedule.js";

/**
 * Weekly copy of the whole production database into a separate backup cluster
 * (BACKUP_MONGO_URL). It is for the team only — the app never reads it.
 *
 * Add-on, never a mirror: every document is upserted by _id, so new records are
 * added and changed ones take their latest value, but nothing is ever deleted
 * from the backup. A record deleted in production stays there.
 *
 * No alerts on failure. A failed run retries a few times, and the next week's
 * run copies everything again anyway, so nothing a failure skipped is lost.
 */

type Db = mongoose.mongo.Db;
type WriteOp = mongoose.mongo.AnyBulkWriteOperation;

// The only database that is backed up. A backend pointed anywhere else — a
// laptop on a test database — schedules nothing.
const PRODUCTION_DB = "fleet-main";
const SCHEDULE = "0 0 * * 1"; // Monday 00:00 — Sunday's data is in
const TIME_ZONE = "Africa/Lusaka";
const BATCH = 500;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 30 * 60 * 1000;
// Kept in the backup database itself, beside the data it describes.
const RUNS_COLLECTION = "_backup_runs";

// The backup is written under production's own database name (fleet-main).
const openBackup = (url: string, dbName: string) =>
  mongoose.createConnection(url, { dbName, serverSelectionTimeoutMS: 15_000 }).asPromise();

async function copyCollection(source: Db, target: Db, name: string): Promise<number> {
  const into = target.collection(name);
  let ops: WriteOp[] = [];
  let copied = 0;
  const flush = async () => {
    if (!ops.length) return;
    await into.bulkWrite(ops, { ordered: false });
    copied += ops.length;
    ops = [];
  };
  for await (const doc of source.collection(name).find({}, { batchSize: BATCH })) {
    ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } });
    if (ops.length >= BATCH) await flush();
  }
  await flush();
  return copied;
}

export async function runBackup(url: string): Promise<Record<string, number>> {
  const source = mongoose.connection.db;
  if (!source || mongoose.connection.readyState !== 1) {
    throw new Error("production database is not connected");
  }
  const backup = await openBackup(url, source.databaseName);
  try {
    const target = backup.db!;
    const startedAt = new Date();
    const counts: Record<string, number> = {};
    // Views are read-through over real collections, which are copied anyway.
    const collections = await source.listCollections({ type: "collection" }, { nameOnly: true }).toArray();
    for (const { name } of collections) {
      if (name.startsWith("system.")) continue;
      counts[name] = await copyCollection(source, target, name);
    }
    await target.collection(RUNS_COLLECTION).insertOne({ startedAt, finishedAt: new Date(), counts });
    return counts;
  } finally {
    await backup.close();
  }
}

async function lastSuccessAt(url: string): Promise<Date | null> {
  const backup = await openBackup(url, mongoose.connection.db?.databaseName || "fleet-main");
  try {
    const last = await backup.db!
      .collection(RUNS_COLLECTION)
      .find()
      .sort({ finishedAt: -1 })
      .limit(1)
      .next();
    return last?.finishedAt ?? null;
  } finally {
    await backup.close();
  }
}

let running = false;

async function attempt(url: string, n: number): Promise<void> {
  // An overlapping run (cron firing during a catch-up) is skipped, not queued.
  if (running) return;
  running = true;
  const t0 = Date.now();
  try {
    const counts = await runBackup(url);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(
      `[Backup] done — ${total} docs across ${Object.keys(counts).length} collections in ${Math.round((Date.now() - t0) / 1000)}s`
    );
  } catch (err: any) {
    console.error(`[Backup] attempt ${n}/${MAX_ATTEMPTS} failed:`, err?.message || err);
    if (n < MAX_ATTEMPTS) setTimeout(() => void attempt(url, n + 1), RETRY_DELAY_MS);
    else console.error("[Backup] giving up until next week's run");
  } finally {
    running = false;
  }
}

export function startWeeklyBackupCron(): void {
  if (process.env.NODE_ENV !== "production") {
    console.log("[Backup] skipped — runs on production only");
    return;
  }
  const url = process.env.BACKUP_MONGO_URL;
  if (!url) {
    console.log("[Backup] skipped — BACKUP_MONGO_URL not set");
    return;
  }
  // NODE_ENV alone is not enough: a local .env can say production while pointing
  // at a test database, and copying that would put test data in the backup.
  const source = databaseOf(process.env.MONGO_URL || "");
  if (source !== PRODUCTION_DB) {
    console.log(`[Backup] skipped — MONGO_URL is "${source}", not the production database ${PRODUCTION_DB}`);
    return;
  }
  if (sameCluster(url, process.env.MONGO_URL || "")) {
    console.error("[Backup] BACKUP_MONGO_URL points at the production cluster — not scheduling");
    return;
  }

  cron.schedule(SCHEDULE, () => void attempt(url, 1), { timezone: TIME_ZONE });

  // Catch up a Monday missed while the server was down. Delayed so the
  // production connection has settled first.
  setTimeout(async () => {
    try {
      if (!isBackupDue(await lastSuccessAt(url), new Date())) return;
    } catch (err: any) {
      // Cannot tell when it last ran — run it; a failure here retries as usual.
      console.error("[Backup] could not read the last run:", err?.message || err);
    }
    void attempt(url, 1);
  }, 60_000);

  console.log("[Backup] scheduled — weekly, Monday 00:00 CAT");
}
