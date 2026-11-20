import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TYRE_POSITIONS,
  LEGACY_TYRE_POSITIONS,
  renameTyrePosition,
} from "../src/lib/tyrePositionMap.js";

test("the list is the inspection sheet: 10 horse, 12 trailer, 2 spares", () => {
  assert.equal(TYRE_POSITIONS.length, 24);
  assert.equal(new Set(TYRE_POSITIONS).size, 24);
  assert.equal(TYRE_POSITIONS[0], "Left Front (1)");
  assert.equal(TYRE_POSITIONS[9], "2nd Diff Right In (10)");
  assert.equal(TYRE_POSITIONS[10], "1st Axle Left Out (11)");
  assert.equal(TYRE_POSITIONS[21], "3rd Axle Right In (22)");
  assert.deepEqual(TYRE_POSITIONS.slice(22), ["1st Spare (23)", "2nd Spare (24)"]);
});

test("every old position has a home in the new list, and no two share one", () => {
  const targets = Object.values(LEGACY_TYRE_POSITIONS);
  assert.equal(targets.length, 23);
  assert.equal(new Set(targets).size, 23);
  for (const t of targets) assert.ok((TYRE_POSITIONS as readonly string[]).includes(t), t);
});

test("old axles 1–2 are the horse's diffs", () => {
  assert.equal(renameTyrePosition("Front Left (1)"), "Left Front (1)");
  assert.equal(renameTyrePosition("Front Right (2)"), "Front Right (6)");
  assert.equal(renameTyrePosition("1st Axle Left Outer (5)"), "1st Diff Left Out (2)");
  assert.equal(renameTyrePosition("1st Axle Left Inner (3)"), "1st Diff Left In (3)");
  assert.equal(renameTyrePosition("2nd Axle Right Outer (10)"), "2nd Diff Right Out (9)");
  assert.equal(renameTyrePosition("2nd Axle Right Inner (8)"), "2nd Diff Right In (10)");
});

test("old axles 3–5 are the trailer's 1st–3rd axle", () => {
  // The dangerous one: the old "1st Axle" was the horse; on the sheet "1st Axle"
  // is the trailer. They must not be matched by name.
  assert.equal(renameTyrePosition("3rd Axle Left Outer (13)"), "1st Axle Left Out (11)");
  assert.equal(renameTyrePosition("3rd Axle Right Inner (12)"), "1st Axle Right In (18)");
  assert.equal(renameTyrePosition("4th Axle Left Inner (15)"), "2nd Axle Left In (14)");
  assert.equal(renameTyrePosition("5th Axle Right Outer (22)"), "3rd Axle Right Out (21)");
});

test("the single old spare becomes the first spare", () => {
  assert.equal(renameTyrePosition("Spare Tyre (23)"), "1st Spare (23)");
});

test("idempotent: a new label is never renamed again", () => {
  for (const p of TYRE_POSITIONS) assert.equal(renameTyrePosition(p), p);
});

test("old labels never collide with new ones, so a re-run cannot double-map", () => {
  const news = new Set<string>(TYRE_POSITIONS);
  for (const old of Object.keys(LEGACY_TYRE_POSITIONS)) assert.ok(!news.has(old), old);
});

test("matching tolerates case and padding; unknown text passes through", () => {
  assert.equal(renameTyrePosition("  front left (1) "), "Left Front (1)");
  assert.equal(renameTyrePosition("Something else"), "Something else");
  assert.equal(renameTyrePosition(""), "");
});
