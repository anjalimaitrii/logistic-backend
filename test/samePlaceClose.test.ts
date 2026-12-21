import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Assignment from "../src/models/Assignment.js";
import Booking from "../src/models/Booking.js";
import Settlement from "../src/models/Settlement.js";
import { closeSamePlacePredecessor } from "../src/services/tripContinuity.js";

// A trip whose last drop is the next job's pickup used to close the moment that
// job was assigned. It now closes when the job is approved — the same moment
// the driver app moves on to the new job.

const query = (value: unknown) => {
  const q: any = {
    select: () => q,
    lean: () => q,
    populate: () => q,
    sort: () => q,
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const at = (city: string) => ({ address: { city } });

const predecessor = (extra: Record<string, unknown> = {}) => ({
  _id: "t28",
  tripStatus: "offloading",
  pickupLocations: [at("Lusaka")],
  dropoffLocations: [at("Serenje")],
  lastPoint: { source: "reassignment", fromBookingId: "t29", prevTripStatus: "offloading" },
  ...extra,
});

const nextJob = (pickup = "Serenje") => ({ _id: "t29", tripId: "TRIP-029", pickupLocations: [at(pickup)] });

let closes: any[];
let assignmentWrites: any[];

const run = async (opts: { prev?: any | null; next?: any; status?: string | null; stillOpen?: boolean }) => {
  closes = [];
  assignmentWrites = [];
  mock.method(Booking, "findOne", () => query(opts.prev === undefined ? predecessor() : opts.prev));
  mock.method(Booking, "findById", () => query(opts.next ?? nextJob()));
  mock.method(Settlement, "findOne", () => query(opts.status === null ? null : { status: opts.status ?? "Approved" }));
  mock.method(Assignment, "findOne", () => query(null)); // no truck number: no GPS lookup
  mock.method(Booking, "findOneAndUpdate", (...args: any[]) => {
    closes.push(args);
    return query(opts.stillOpen === false ? null : { _id: "t28", tripStatus: "completed" });
  });
  mock.method(Assignment, "updateOne", (...args: any[]) => { assignmentWrites.push(args); return query(null); });
  return closeSamePlacePredecessor("t29");
};

beforeEach(() => mock.restoreAll());

test("approved: the trip ending at this job's pickup is completed, with its assignment", async () => {
  assert.equal(await run({}), true);
  assert.equal(closes.length, 1);
  assert.deepEqual(closes[0][0], { _id: "t28", tripStatus: { $nin: ["completed", "delivered"] } });
  assert.equal(closes[0][1].$set.tripStatus, "completed");
  assert.deepEqual(assignmentWrites[0], [{ bookingId: "t28" }, { queueStatus: "completed" }]);
});

test("not approved yet (or no settlement): the trip stays open", async () => {
  for (const status of ["Pending", null]) {
    assert.equal(await run({ status }), false);
    assert.equal(closes.length, 0, String(status));
  }
});

test("a next job somewhere else does not close it: that drive is still ahead", async () => {
  assert.equal(await run({ next: nextJob("Kabwe") }), false);
  assert.equal(closes.length, 0);
});

test("a trip that still had cargo aboard when the job was assigned is not closed here", async () => {
  const midTrip = predecessor({
    tripStatus: "offloading_2",
    dropoffLocations: [at("Kapiri"), at("Serenje")],
    lastPoint: { source: "reassignment", fromBookingId: "t29", prevTripStatus: "offloading_1" },
  });
  assert.equal(await run({ prev: midTrip }), false);
  assert.equal(closes.length, 0);
});

test("a returning trip at the same place closes the same way", async () => {
  const returning = predecessor({
    tripStatus: "returning",
    lastPoint: { source: "reassignment", fromBookingId: "t29", prevTripStatus: "returning" },
  });
  assert.equal(await run({ prev: returning }), true);
});

test("nothing diverted to this job, or already closed (re-approval): nothing is written twice", async () => {
  assert.equal(await run({ prev: null }), false);
  assert.equal(closes.length, 0);

  assert.equal(await run({ stillOpen: false }), false);
  assert.equal(assignmentWrites.length, 0);
});
