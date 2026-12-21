import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Assignment from "../src/models/Assignment.js";
import Booking from "../src/models/Booking.js";
import Settlement from "../src/models/Settlement.js";
import Driver from "../src/models/Driver.js";
import { updateDriverTripStatus } from "../src/controllers/driverAppController.js";

process.env.JWT_SECRET ||= "test-only-secret";

// A Mongoose query stand-in: chainable, and awaitable to `value`.
const query = (value: unknown) => {
  const q: any = {
    select: () => q,
    lean: () => q,
    populate: () => q,
    sort: () => q,
    collation: () => q,
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(value).then(resolve, reject),
  };
  return q;
};

const fakeRes = () => {
  const res: any = { code: 200, body: undefined, headers: {} };
  res.status = (c: number) => { res.code = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  res.set = (k: string, v: string) => { res.headers[k] = v; return res; };
  return res;
};

const ONE_STOP = { _id: "b1", tripId: "TRIP-1", tripStatus: "started", pickupLocations: [{}], dropoffLocations: [{}] };
const ASSIGNMENT = { _id: "as1", bookingId: "b1", driverId: "d1", truckNumber: "" };

let writes: unknown[];
let driverUpdates: unknown[];

beforeEach(() => {
  mock.restoreAll();
  writes = [];
  driverUpdates = [];
  mock.method(Booking, "findOneAndUpdate", (...args: unknown[]) => {
    writes.push(args);
    return query({ _id: "b1" });
  });
  mock.method(Booking, "findByIdAndUpdate", (...args: unknown[]) => { writes.push(args); return query(null); });
  mock.method(Booking, "findOne", () => query(null)); // onTripStarted: no predecessor
  mock.method(Settlement, "exists", () => query({ _id: "s1" }));
  mock.method(Assignment, "find", () => query([]));
  mock.method(Driver, "findByIdAndUpdate", (...args: unknown[]) => { driverUpdates.push(args); return query(null); });
});

const call = async (user: unknown, body: unknown) => {
  const res = fakeRes();
  let nextErr: unknown;
  await updateDriverTripStatus({ params: { bookingId: "b1" }, body, user } as any, res, (e: unknown) => { nextErr = e; });
  assert.equal(nextErr, undefined, `handler errored: ${nextErr}`);
  return res;
};

const atStatus = (tripStatus: string, extra: Record<string, unknown> = {}) => {
  mock.method(Assignment, "findOne", () => query({ ...ASSIGNMENT, queueStatus: "active" }));
  mock.method(Booking, "findById", () => query({ ...ONE_STOP, tripStatus, ...extra }));
};

const DRIVER = { id: "d1", role: "driver" };

test("only a driver token may move a trip from the driver app", async () => {
  const res = await call({ id: "a1", role: "admin" }, { tripStatus: "arrived" });
  assert.equal(res.code, 403);
  assert.equal(writes.length, 0);
});

test("a driver cannot move a job that is not their active assignment", async () => {
  const seen: unknown[] = [];
  mock.method(Assignment, "findOne", (filter: unknown) => { seen.push(filter); return query(null); });
  const res = await call(DRIVER, { tripStatus: "arrived" });
  assert.equal(res.code, 403);
  assert.equal(res.body.message, "This job is not assigned to you.");
  assert.deepEqual(seen[0], { bookingId: "b1", driverId: "d1", queueStatus: { $in: ["active", "queued"] } });
  assert.equal(writes.length, 0);
});

test("a job the accountant has not approved cannot be moved, as it is not shown", async () => {
  atStatus("");
  mock.method(Settlement, "exists", () => query(null));
  const res = await call(DRIVER, { tripStatus: "started" });
  assert.equal(res.code, 403);
  assert.match(res.body.message, /approval/);
  assert.equal(writes.length, 0);
});

test("the final leg and completion are refused from the driver app", async () => {
  atStatus("started");
  for (const tripStatus of ["returning", "repositioning", "completed"]) {
    const res = await call(DRIVER, { tripStatus });
    assert.equal(res.code, 400, tripStatus);
  }
  assert.equal(writes.length, 0);
});

test("a step out of order is refused with a conflict and nothing is written", async () => {
  atStatus("started");
  const res = await call(DRIVER, { tripStatus: "reached" });
  assert.equal(res.code, 409);
  assert.match(res.body.message, /Trip Start/);
  assert.equal(writes.length, 0);
});

test("a booking that no longer exists is a 404", async () => {
  mock.method(Assignment, "findOne", () => query({ ...ASSIGNMENT }));
  mock.method(Booking, "findById", () => query(null));
  const res = await call(DRIVER, { tripStatus: "arrived" });
  assert.equal(res.code, 404);
  assert.equal(writes.length, 0);
});

test("retrying the step the trip is already at succeeds without a second write", async () => {
  atStatus("reached");
  const res = await call(DRIVER, { tripStatus: "reached" });
  assert.equal(res.code, 200);
  assert.equal(writes.length, 0);
});

test("the write only lands if nobody moved the trip since it was read", async () => {
  atStatus("arrived");
  await call(DRIVER, { tripStatus: "loading" });
  const [filter] = writes[0] as [any];
  assert.deepEqual(filter, { _id: "b1", tripStatus: "arrived" });
});

test("a missing status is matched as missing, not as any status", async () => {
  mock.method(Assignment, "findOne", () => query({ ...ASSIGNMENT }));
  mock.method(Booking, "findById", () => query({ ...ONE_STOP, tripStatus: undefined }));
  await call(DRIVER, { tripStatus: "started" });
  const [filter] = writes[0] as [any];
  assert.deepEqual(filter, { _id: "b1", tripStatus: { $in: [null] } });
});

test("losing a race to the same step is fine; losing it to another step is a conflict", async () => {
  let reads = 0;
  mock.method(Assignment, "findOne", () => query({ ...ASSIGNMENT }));
  mock.method(Booking, "findById", () => query(reads++ === 0 ? { ...ONE_STOP, tripStatus: "arrived" } : { tripStatus: "loading" }));
  mock.method(Booking, "findOneAndUpdate", (...args: unknown[]) => { writes.push(args); return query(null); });
  assert.equal((await call(DRIVER, { tripStatus: "loading" })).code, 200);

  reads = 0;
  mock.method(Booking, "findById", () => query(reads++ === 0 ? { ...ONE_STOP, tripStatus: "arrived" } : { tripStatus: "offloading" }));
  const res = await call(DRIVER, { tripStatus: "loading" });
  assert.equal(res.code, 409);
  assert.match(res.body.message, /Offloaded/);
});

test("a driver cannot start a second job while another still carries cargo", async () => {
  atStatus("");
  mock.method(Assignment, "find", () => query([
    { bookingId: { tripId: "TRIP-A", tripStatus: "loading", pickupLocations: [{}], dropoffLocations: [{}] } },
  ]));
  const res = await call(DRIVER, { tripStatus: "started" });
  assert.equal(res.code, 409);
  assert.equal(res.body.message, 'Finish TRIP-A first: it is at "Loading".');
  assert.equal(writes.length, 0);
});

test("a previous trip whose cargo is off does not block the next start", async () => {
  atStatus("");
  mock.method(Assignment, "find", () => query([
    { bookingId: { tripId: "TRIP-A", tripStatus: "offloading", pickupLocations: [{}], dropoffLocations: [{}] } },
    { bookingId: { tripId: "TRIP-B", tripStatus: "returning", pickupLocations: [{}], dropoffLocations: [{}] } },
  ]));
  const res = await call(DRIVER, { tripStatus: "started" });
  assert.equal(res.code, 200);
  assert.equal(writes.length, 1);
});

test("the running-job check covers the driver and the truck", async () => {
  const filters: any[] = [];
  mock.method(Assignment, "findOne", () => query({ ...ASSIGNMENT, truckNumber: "ABZ 1" }));
  mock.method(Booking, "findById", () => query({ ...ONE_STOP, tripStatus: "" }));
  mock.method(Assignment, "find", (f: unknown) => { filters.push(f); return query([]); });
  await call(DRIVER, { tripStatus: "started" });
  assert.deepEqual(filters[0].$or, [{ driverId: "d1" }, { truckNumber: "ABZ 1" }]);
  assert.equal(filters[0].queueStatus, "active");
});

test("receipt fields sent with an earlier step are ignored, so they cannot wipe the POD", async () => {
  atStatus("started");
  await call(DRIVER, { tripStatus: "arrived", deliveryOrders: [], damages: [], attachments: [] });
  const [, update] = writes[0] as [unknown, any];
  assert.equal(update.$set.deliveryOrders, undefined);
  assert.equal(update.$addToSet, undefined);
  assert.equal(update.$push.damages, undefined);
});

test("a bad receipt at the last drop is a 400 and nothing is written", async () => {
  atStatus("reached");
  const res = await call(DRIVER, { tripStatus: "offloading", deliveryOrders: ["POD-1"], damages: [{ quantity: "2", amount: "abc" }] });
  assert.equal(res.code, 400);
  assert.equal(writes.length, 0);
});

test("the last drop adds the receipt to what ops entered, and frees the driver like the ops path", async () => {
  atStatus("reached");
  const res = await call(DRIVER, {
    tripStatus: "OFFLOADING",
    deliveryOrders: ["POD-1"],
    damages: [{ quantity: "2 bags", amount: 1500 }],
    attachments: ["https://s3/x.jpg"],
  });
  assert.equal(res.code, 200);
  assert.equal(writes.length, 1);
  const [, update] = writes[0] as [unknown, any];
  assert.equal(update.$set.tripStatus, "offloading");
  assert.equal(update.$set.deliveryOrders, undefined, "never replaced");
  assert.deepEqual(update.$addToSet.deliveryOrders, { $each: ["POD-1"] });
  assert.deepEqual(update.$addToSet.attachments, { $each: [{ name: "x.jpg", url: "https://s3/x.jpg" }] });
  assert.deepEqual(update.$push.damages, { $each: [{ quantity: "2 bags", amount: 1500 }] });
  assert.deepEqual(driverUpdates[0], ["d1", { driverStatus: "offloading" }]);
});

test("the old build's started → loading still goes through", async () => {
  atStatus("started");
  const res = await call(DRIVER, { tripStatus: "loading" });
  assert.equal(res.code, 200);
  assert.equal(writes.length, 1);
});
