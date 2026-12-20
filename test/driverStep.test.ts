import { test } from "node:test";
import assert from "node:assert/strict";
import { driverSteps, checkDriverStep, driverStepLabel, isRunningCargo, driverTripRank } from "../src/lib/driverStep.js";

const FLEET_MESSAGE = "This trip is with the fleet team now.";

const ok = (current: string | undefined, requested: string | undefined, p = 1, d = 1) => {
  const r = checkDriverStep(current, requested, p, d);
  assert.equal(r.ok, true, `${current} → ${requested} should be allowed, got ${JSON.stringify(r)}`);
  return r;
};

const refused = (current: string | undefined, requested: string | undefined, status: number, p = 1, d = 1) => {
  const r = checkDriverStep(current, requested, p, d);
  assert.equal(r.ok, false, `${current} → ${requested} should be refused`);
  if (!r.ok) assert.equal(r.status, status, `${current} → ${requested}: ${r.message}`);
  return r;
};

test("single-stop trips use the web's unsuffixed ids, without the final leg", () => {
  assert.deepEqual(driverSteps(1, 1), ["started", "arrived", "loading", "departed", "reached", "offloading"]);
});

test("a second pickup suffixes every stop step, the single drop included", () => {
  assert.deepEqual(driverSteps(2, 1), [
    "started",
    "arrived_1", "loading_1", "departed_1",
    "arrived_2", "loading_2", "departed_2",
    "reached_1", "offloading_1",
  ]);
});

test("a booking with no stop rows counts as one pickup and one drop, like the web", () => {
  assert.deepEqual(driverSteps(0, 0), driverSteps(1, 1));
});

test("each single-stop step is accepted right after the one before it", () => {
  ok("", "started");
  ok("pending", "started");
  ok(undefined, "started");
  ok("started", "arrived");
  ok("arrived", "loading");
  ok("loading", "departed");
  ok("departed", "reached");
  ok("reached", "offloading");
});

test("the accepted step comes back normalised", () => {
  const r = ok(" Loading ", "DEPARTED");
  assert.equal(r.ok && r.step, "departed");
});

test("the live 1.0.2 build may skip the arrival step it does not have", () => {
  ok("started", "loading");
  ok("departed_1", "loading_2", 2, 2);
  ok("started", "loading_1", 2, 2);
});

test("only an arrival may be skipped, nothing else", () => {
  refused("started", "departed", 409);
  refused("arrived", "departed", 409);
  refused("started", "reached", 409);
  refused("departed_1", "departed_2", 409, 2, 2);
});

test("a driver cannot step back", () => {
  const back = refused("loading", "started", 409);
  assert.match(!back.ok ? back.message : "", /Loading/);
  refused("offloading", "reached", 409);
});

test("repeating the step the trip is already at is a harmless retry, not an error", () => {
  const r = ok("loading", "LOADING");
  assert.equal(r.ok && r.repeat, true);
  assert.equal(r.ok && r.step, "loading");
  const fresh = ok("arrived", "loading");
  assert.equal(fresh.ok && fresh.repeat, undefined);
});

test("a refused step names where the trip is with the web's label, not its id", () => {
  const r = refused("reached", "arrived", 409);
  assert.equal(!r.ok && r.message, 'This trip is now at "Reached". Refresh and try again.');
  const multi = refused("loading_2", "reached_2", 409, 2, 2);
  assert.match(!multi.ok ? multi.message : "", /"B · Load"/);
  const fresh = refused("", "loading", 409);
  assert.match(!fresh.ok ? fresh.message : "", /"Not started"/);
});

test("statuses the driver may never set are refused as bad requests", () => {
  for (const s of ["returning", "repositioning", "completed", "offloading_1", "junk", "", undefined]) {
    refused("offloading", s, 400);
  }
});

test("once the trip is on its final leg or completed, the fleet team owns it", () => {
  for (const current of ["returning", "repositioning", "completed", " Completed "]) {
    const r = refused(current, "started", 409);
    assert.equal(!r.ok && r.message, FLEET_MESSAGE);
  }
});

test("an unknown stored status reads as not started, as on the web", () => {
  ok("in_transit", "started");
  refused("in_transit", "loading", 409);
});

test("multi-drop trips walk every drop in order", () => {
  ok("departed_1", "reached_1", 1, 3);
  ok("reached_1", "offloading_1", 1, 3);
  ok("offloading_1", "reached_2", 1, 3);
  ok("reached_3", "offloading_3", 1, 3);
  refused("offloading_1", "offloading_3", 409, 1, 3);
});

test("step labels match the web job view", () => {
  assert.equal(driverStepLabel("started", 1, 1), "Trip Start");
  assert.equal(driverStepLabel("arrived", 1, 1), "Reached Pickup");
  assert.equal(driverStepLabel("offloading", 1, 1), "Offloaded");
  assert.equal(driverStepLabel("arrived_2", 2, 2), "B · Arrived");
  assert.equal(driverStepLabel("departed_1", 2, 2), "A · Depart");
  assert.equal(driverStepLabel("reached_1", 2, 2), "C · Reached");
  assert.equal(driverStepLabel("offloading_2", 2, 2), "D · Offloaded");
  assert.equal(driverStepLabel("returning", 1, 1), "Returning");
  assert.equal(driverStepLabel("", 1, 1), "Not started");
  assert.equal(driverStepLabel("junk", 1, 1), "Not started");
});

test("a trip is running with cargo from Trip Start until its last drop", () => {
  assert.equal(isRunningCargo("", 1, 1), false);
  assert.equal(isRunningCargo("pending", 1, 1), false);
  assert.equal(isRunningCargo("started", 1, 1), true);
  assert.equal(isRunningCargo("loading", 1, 1), true);
  assert.equal(isRunningCargo("offloading_1", 1, 2), true, "first of two drops");
  assert.equal(isRunningCargo("offloading", 1, 1), false, "last drop: cargo is off");
  assert.equal(isRunningCargo("returning", 1, 1), false);
  assert.equal(isRunningCargo("completed", 1, 1), false);
});

test("the driver's list puts the trip being driven first, then the next job, then finished cargo", () => {
  assert.ok(driverTripRank("loading", 1, 1) < driverTripRank("", 1, 1));
  assert.ok(driverTripRank("", 1, 1) < driverTripRank("offloading", 1, 1));
  assert.ok(driverTripRank("", 1, 1) < driverTripRank("returning", 1, 1));
});
