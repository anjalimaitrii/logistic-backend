import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Assignment from "../src/models/Assignment.js";
import Booking from "../src/models/Booking.js";
import Settlement from "../src/models/Settlement.js";
import TripGap from "../src/models/TripGap.js";
import Driver from "../src/models/Driver.js";
import { getDriverTrips, updateDriverTripStatus } from "../src/controllers/driverAppController.js";

process.env.JWT_SECRET ||= "test-only-secret";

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

const fakeRes = () => {
  const res: any = { code: 200, body: undefined };
  res.status = (c: number) => { res.code = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  res.set = () => res;
  return res;
};

const booking = (_id: string, tripStatus: string, extra: Record<string, unknown> = {}) => ({
  _id, tripId: _id.toUpperCase(), tripStatus, pickupLocations: [{}], dropoffLocations: [{}], ...extra,
});

const DRIVER = { id: "d1", role: "driver" };

beforeEach(() => mock.restoreAll());

// ── The trip list ───────────────────────────────────────────────────────────

const listTrips = async (opts: { active: any[]; queued: any | null; approved: string[]; gaps?: any[] }) => {
  mock.method(Assignment, "exists", () => query(opts.active.length ? { _id: "x" } : null));
  mock.method(Assignment, "find", () => query(opts.active));
  mock.method(Assignment, "findOne", () => query(opts.queued));
  mock.method(Settlement, "find", (filter: any) =>
    query(filter?.status === "Approved" ? opts.approved.map((b) => ({ bookingId: b })) : []));
  mock.method(Settlement, "exists", (filter: any) => query(opts.approved.includes(String(filter.bookingId)) ? { _id: "s" } : null));
  mock.method(TripGap, "find", () => query(opts.gaps || []));
  const res = fakeRes();
  await getDriverTrips({ user: DRIVER } as any, res, (e: unknown) => { throw e; });
  return res.body;
};

const active = (b: any) => ({ _id: `a-${b._id}`, queueStatus: "active", truckNumber: "T1", bookingId: b });
const queuedJob = { _id: "a-next", queueStatus: "queued", truckNumber: "T1", bookingId: booking("next", "") };

test("once the current trip's cargo is off, the approved next job is sent", async () => {
  const body = await listTrips({ active: [active(booking("t19", "repositioning"))], queued: queuedJob, approved: ["t19", "next"] });
  assert.equal(body.nextJob.booking._id, "next");
  assert.equal(body.nextJob.assignment.queueStatus, "queued");
  assert.deepEqual(body.data.map((t: any) => t.booking._id), ["t19"]);
});

test("a next job the accountant has not approved is not sent", async () => {
  const body = await listTrips({ active: [active(booking("t19", "repositioning"))], queued: queuedJob, approved: ["t19"] });
  assert.equal(body.nextJob, null);
});

test("while the current trip still has cargo aboard, or has not started, no next job is sent", async () => {
  for (const status of ["loading", "", "offloading_1"]) {
    const current = booking("t19", status, status === "offloading_1" ? { dropoffLocations: [{}, {}] } : {});
    const body = await listTrips({ active: [active(current)], queued: queuedJob, approved: ["t19", "next"] });
    assert.equal(body.nextJob, null, status || "not started");
  }
});

test("each trip carries its empty legs: unclaimed on the earlier trip, claimed-by-next on the next job", async () => {
  const gaps = [{ _id: "g1", prevBookingId: "t19", nextBookingId: "next", fromLabel: "Kabwe", toLabel: "Serenje", status: "unattributed" }];
  const body = await listTrips({ active: [active(booking("t19", "repositioning"))], queued: queuedJob, approved: ["t19", "next"], gaps });
  assert.deepEqual(body.data[0].booking.emptyLegs, [{ place: "after", kind: "transit", label: "Empty · Transit", from: "Kabwe", to: "Serenje" }]);
  assert.deepEqual(body.nextJob.booking.emptyLegs, []);

  const claimedByNext = [{ ...gaps[0], status: "claimed", claimedByBookingId: "next" }];
  const body2 = await listTrips({ active: [active(booking("t19", "repositioning"))], queued: queuedJob, approved: ["t19", "next"], gaps: claimedByNext });
  assert.deepEqual(body2.data[0].booking.emptyLegs, []);
  assert.equal(body2.nextJob.booking.emptyLegs[0].place, "before");
});

// ── Starting the next job ───────────────────────────────────────────────────

let writes: unknown[];

const startNext = async (opts: { first?: string; others?: any[]; requested?: string } = {}) => {
  writes = [];
  mock.method(Assignment, "findOne", (filter: any) => {
    if (filter?.bookingId) return query({ _id: "a-next", bookingId: "next", driverId: "d1", truckNumber: "T1", queueStatus: "queued" });
    return query({ _id: opts.first ?? "a-next" }); // the driver's first queued job
  });
  mock.method(Booking, "findById", () => query(booking("next", "")));
  mock.method(Settlement, "exists", () => query({ _id: "s" }));
  mock.method(Assignment, "find", () => query((opts.others || []).map((b) => ({ bookingId: b }))));
  mock.method(Booking, "findOneAndUpdate", (...args: unknown[]) => { writes.push(args); return query({ _id: "next" }); });
  mock.method(Booking, "findOne", () => query(null));
  mock.method(Booking, "findByIdAndUpdate", () => query(null));
  mock.method(Driver, "findByIdAndUpdate", () => query(null));
  const promoted: unknown[] = [];
  mock.method(Assignment, "findByIdAndUpdate", (...args: unknown[]) => { promoted.push(args); return query(null); });
  const res = fakeRes();
  (res as any).promoted = promoted;
  await updateDriverTripStatus({ params: { bookingId: "next" }, body: { tripStatus: opts.requested ?? "started" }, user: DRIVER } as any, res, (e: unknown) => { throw e; });
  return res;
};

test("the driver can start their next job once the current trip's cargo is off", async () => {
  const res = await startNext({ others: [booking("t19", "repositioning")] });
  assert.equal(res.code, 200);
  assert.equal(writes.length, 1);
  assert.deepEqual((res as any).promoted[0], ["a-next", { queueStatus: "active" }], "the queued job becomes active, as when ops start it");
});

test("the next job cannot start while the current trip still has cargo aboard or has not started", async () => {
  for (const status of ["loading", ""]) {
    const res = await startNext({ others: [booking("t19", status)] });
    assert.equal(res.code, 409, status || "not started");
    assert.match(res.body.message, /Finish T19 first/);
    assert.equal(writes.length, 0);
  }
});

test("only the first job in the queue can be started", async () => {
  const res = await startNext({ first: "a-other" });
  assert.equal(res.code, 409);
  assert.equal(writes.length, 0);
});

test("a queued job only takes Trip Start, nothing further", async () => {
  const res = await startNext({ requested: "arrived" });
  assert.equal(res.code, 409);
  assert.equal(writes.length, 0);
});

test("before the next job is approved the driver sees no change: a diverted trip shows as it stood, without the new empty leg", async () => {
  const diverted = (prev: string) => booking("t19", "repositioning", {
    lastPoint: { label: "Serenje (NEXT pickup)", source: "reassignment", prevTripStatus: prev },
  });
  const gaps = [{ _id: "g1", prevBookingId: "t19", nextBookingId: "next", fromLabel: "Kabwe", toLabel: "Serenje", status: "unattributed" }];

  const before = await listTrips({ active: [active(diverted("offloading"))], queued: queuedJob, approved: ["t19"], gaps });
  assert.equal(before.nextJob, null);
  assert.equal(before.data[0].booking.tripStatus, "offloading");
  assert.equal(before.data[0].booking.lastPoint, undefined);
  assert.deepEqual(before.data[0].booking.emptyLegs, []);

  const returning = await listTrips({ active: [active(diverted("returning"))], queued: queuedJob, approved: ["t19"], gaps });
  assert.equal(returning.data[0].booking.tripStatus, "returning");

  const after = await listTrips({ active: [active(diverted("offloading"))], queued: queuedJob, approved: ["t19", "next"], gaps });
  assert.equal(after.data[0].booking.tripStatus, "repositioning");
  assert.equal(after.data[0].booking.lastPoint.label, "Serenje (NEXT pickup)");
  assert.equal(after.data[0].booking.emptyLegs.length, 1);
});

// ── A trip closed the moment the next job was assigned at its last drop ──────

const closedAtAssign = (prev: string) => booking("t28", "completed", {
  lastPoint: { label: "Serenje (NEXT pickup)", source: "reassignment", fromBookingId: "next", prevTripStatus: prev },
});

const listWithNoActive = async (opts: { closed: any | null; ownedByDriver?: boolean }) => {
  mock.method(Assignment, "exists", (filter: any) =>
    query(filter?.queueStatus === "active" ? null : opts.ownedByDriver === false ? null : { _id: "a28" }));
  mock.method(Assignment, "find", () => query([]));
  mock.method(Assignment, "findOne", () => query({ _id: "a-next", queueStatus: "queued", truckNumber: "T1", bookingId: "next" }));
  mock.method(Booking, "findOne", () => query(opts.closed));
  mock.method(Settlement, "find", () => query([]));
  mock.method(Settlement, "exists", () => query(null)); // the next job is not approved yet
  mock.method(TripGap, "find", () => query([]));
  const res = fakeRes();
  await getDriverTrips({ user: DRIVER } as any, res, (e: unknown) => { throw e; });
  return res.body;
};

test("a trip closed when the next job was assigned at its last drop still shows, as it stood, until that job is approved", async () => {
  const body = await listWithNoActive({ closed: closedAtAssign("offloading") });
  assert.equal(body.nextJob, null);
  assert.equal(body.data.length, 1, "the driver's screen does not go blank");
  assert.equal(body.data[0].booking.tripId, "T28");
  assert.equal(body.data[0].booking.tripStatus, "offloading");
  assert.equal(body.data[0].booking.lastPoint, undefined);

  const returning = await listWithNoActive({ closed: closedAtAssign("returning") });
  assert.equal(returning.data[0].booking.tripStatus, "returning");
});

test("no such trip, or one that is not this driver's: nothing is invented", async () => {
  assert.deepEqual((await listWithNoActive({ closed: null })).data, []);
  assert.deepEqual((await listWithNoActive({ closed: closedAtAssign("offloading"), ownedByDriver: false })).data, []);
});
