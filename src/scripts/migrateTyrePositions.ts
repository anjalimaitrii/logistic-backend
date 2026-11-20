/**
 * Renames stored tyre positions from the old straight-through axle list to the
 * inspection sheet's Horse / Trailer / Spare names (see lib/tyrePositionMap).
 *
 * Touches:  Truck.tyres[].position, Truck.tireSerialNumber[], TruckInspection.tyres[].position
 * Safe to re-run: new labels never match an old one, so nothing is renamed twice.
 *
 * Dry run (default) prints what would change. Writes only with --apply, and
 * saves every touched document's old values to a backup file first.
 *
 *   node --import tsx src/scripts/migrateTyrePositions.ts                 # dry run
 *   node --import tsx src/scripts/migrateTyrePositions.ts --apply --backup=./tyres-backup.json
 *
 * MIGRATE_MONGO_URL, if set, wins over MONGO_URL — so a one-off run can point at
 * a database without editing env files.
 */
import "../loadEnv.js";
import fs from "fs";
import mongoose from "mongoose";
import { renameTyrePosition } from "../lib/tyrePositionMap.js";

const apply = process.argv.includes("--apply");
const backupArg = process.argv.find((a) => a.startsWith("--backup="));
const backupPath = backupArg ? backupArg.slice("--backup=".length) : `./tyre-positions-backup-${Date.now()}.json`;

const renameAll = (list: any[] | undefined) => (list || []).map((p) => renameTyrePosition(String(p ?? "")));
const renameIn = (list: any[] | undefined) =>
  (list || []).map((t) => ({ ...t, position: renameTyrePosition(String(t?.position ?? "")) }));
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const uri = process.env.MIGRATE_MONGO_URL || process.env.MONGO_URL;
  if (!uri) throw new Error("MONGO_URL is not set");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db!;
  console.log(`[tyres] db: ${mongoose.connection.name} — ${apply ? "APPLY" : "dry run"}\n`);

  const backup: any = { takenAt: new Date(), trucks: [], inspections: [] };
  const truckOps: any[] = [];
  const inspectionOps: any[] = [];

  const trucks = await db.collection("trucks")
    .find({ $or: [{ "tyres.0": { $exists: true } }, { "tireSerialNumber.0": { $exists: true } }] })
    .project({ truckId: 1, tyres: 1, tireSerialNumber: 1 })
    .toArray();
  for (const t of trucks) {
    const tyres = renameIn(t.tyres);
    const flat = Array.isArray(t.tireSerialNumber) ? renameAll(t.tireSerialNumber) : t.tireSerialNumber;
    if (same(tyres, t.tyres || []) && same(flat, t.tireSerialNumber)) continue;
    backup.trucks.push({ _id: t._id, truckId: t.truckId, tyres: t.tyres, tireSerialNumber: t.tireSerialNumber });
    truckOps.push({ updateOne: { filter: { _id: t._id }, update: { $set: { tyres, tireSerialNumber: flat } } } });
    console.log(`truck ${t.truckId}:`);
    (t.tyres || []).forEach((x: any, i: number) => {
      if (x?.position !== tyres[i].position) console.log(`   ${x.position}  ->  ${tyres[i].position}   [${x.serial || ""}]`);
    });
  }

  const inspections = await db.collection("truckinspections")
    .find({ "tyres.0": { $exists: true } })
    .project({ truckNumber: 1, tyres: 1 })
    .toArray();
  for (const ins of inspections) {
    const tyres = renameIn(ins.tyres);
    if (same(tyres, ins.tyres)) continue;
    backup.inspections.push({ _id: ins._id, tyres: ins.tyres });
    inspectionOps.push({ updateOne: { filter: { _id: ins._id }, update: { $set: { tyres } } } });
    console.log(`inspection ${ins._id} (${ins.truckNumber || ""}): ${tyres.length} tyre(s) renamed`);
  }

  console.log(`\n[tyres] ${truckOps.length} truck(s), ${inspectionOps.length} inspection(s) to change`);
  if (!apply || (!truckOps.length && !inspectionOps.length)) {
    if (!apply) console.log("[tyres] dry run — nothing written. Re-run with --apply to write.");
    return;
  }

  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2));
  console.log(`[tyres] backup written: ${backupPath}`);
  if (truckOps.length) console.log("[tyres] trucks modified:", (await db.collection("trucks").bulkWrite(truckOps)).modifiedCount);
  if (inspectionOps.length) console.log("[tyres] inspections modified:", (await db.collection("truckinspections").bulkWrite(inspectionOps)).modifiedCount);
}

main()
  .catch((e) => { console.error("[tyres] failed:", e?.message || e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
