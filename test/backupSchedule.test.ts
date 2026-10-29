import { test } from "node:test";
import assert from "node:assert/strict";
import { isBackupDue, sameCluster, databaseOf } from "../src/lib/backupSchedule.js";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-11-02T00:30:00+02:00");

test("a backup that has never run is due", () => {
  assert.equal(isBackupDue(null, now), true);
});

test("a backup from earlier this week is not due", () => {
  assert.equal(isBackupDue(new Date(now.getTime() - 3 * DAY), now), false);
});

test("a run missed while the server was down is due once a week has passed", () => {
  assert.equal(isBackupDue(new Date(now.getTime() - 7 * DAY - 60_000), now), true);
});

test("a restart just before the weekly slot does not run it early", () => {
  // Last run Monday 00:00, restart the following Sunday 23:00 — the cron gets it.
  assert.equal(isBackupDue(new Date(now.getTime() - 7 * DAY + 60 * 60_000), now), false);
});

test("same host is the same cluster, whatever the credentials or path", () => {
  assert.equal(
    sameCluster(
      "mongodb+srv://a:x@cluster0.f4rvt4i.mongodb.net/fleet-main",
      "mongodb+srv://b:y@Cluster0.F4RVT4I.mongodb.net/?retryWrites=true"
    ),
    true
  );
});

test("different hosts are different clusters", () => {
  assert.equal(
    sameCluster(
      "mongodb+srv://a:x@cluster0.f4rvt4i.mongodb.net/fleet-main",
      "mongodb+srv://b:y@cluster0.vlc8chf.mongodb.net/"
    ),
    false
  );
});

test("an unreadable URL is treated as the same cluster, so nothing is written", () => {
  assert.equal(sameCluster("not a url", "mongodb+srv://b:y@cluster0.vlc8chf.mongodb.net/"), true);
});

test("the database is read from the connection string's path", () => {
  assert.equal(databaseOf("mongodb+srv://a:x@cluster0.f4rvt4i.mongodb.net/fleet-main?appName=Cluster0"), "fleet-main");
});

test("a connection string naming no database means Mongo's default, test", () => {
  assert.equal(databaseOf("mongodb+srv://a:x@cluster0.qd97ie9.mongodb.net/"), "test");
  assert.equal(databaseOf("mongodb+srv://a:x@cluster0.qd97ie9.mongodb.net"), "test");
});

test("an unreadable connection string names no database", () => {
  assert.equal(databaseOf("not a url"), "");
});
