import { test } from "node:test";
import assert from "node:assert/strict";
import { queuedJobActivation } from "../src/lib/queueActivation.js";

const ready = {
  queueStatus: "queued",
  approved: true,
  driverHasActiveTrip: false,
  isNextInQueue: true,
};

test("approved, queued, driver free, first in line: activates", () => {
  assert.deepEqual(queuedJobActivation(ready), { activate: true });
});

test("TRIP-017 case: previous trip closed on assign, job approved later", () => {
  // Driver finished TRIP-016 (closed at assignment), TRIP-017 then approved.
  const d = queuedJobActivation({ ...ready });
  assert.equal(d.activate, true);
});

test("not approved yet: stays queued", () => {
  const d = queuedJobActivation({ ...ready, approved: false });
  assert.equal(d.activate, false);
});

test("driver still running the previous trip: stays queued", () => {
  // Retargeted trip (different city) is still active; its completion promotes.
  const d = queuedJobActivation({ ...ready, driverHasActiveTrip: true });
  assert.equal(d.activate, false);
});

test("another queued trip is ahead: keeps queue order", () => {
  const d = queuedJobActivation({ ...ready, isNextInQueue: false });
  assert.equal(d.activate, false);
});

test("already active or completed: nothing to promote", () => {
  for (const s of ["active", "completed", "", undefined]) {
    assert.equal(queuedJobActivation({ ...ready, queueStatus: s }).activate, false, String(s));
  }
});

test("queueStatus is read case- and padding-insensitively", () => {
  assert.equal(queuedJobActivation({ ...ready, queueStatus: " Queued " }).activate, true);
});
