import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import Driver from "../src/models/Driver.js";
import Assignment from "../src/models/Assignment.js";
import Settlement from "../src/models/Settlement.js";
import TripGap from "../src/models/TripGap.js";
import { loginDriver, requireActiveDriver, getDriverTrips } from "../src/controllers/driverAppController.js";

process.env.JWT_SECRET ||= "test-only-secret";

const query = (value: unknown, seen?: Record<string, unknown>) => {
  const q: any = {
    select: (v: unknown) => { if (seen) seen.select = v; return q; },
    lean: () => q,
    populate: (v: unknown) => { if (seen) seen.populate = v; return q; },
    sort: () => q,
    collation: (v: unknown) => { if (seen) seen.collation = v; return q; },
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

let hash: string;
let ipCounter = 0;

beforeEach(() => {
  mock.restoreAll();
  hash ??= bcrypt.hashSync("right-pass", 4);
});

const login = async (body: unknown, ip = `10.0.0.${++ipCounter}`) => {
  const res = fakeRes();
  let err: unknown;
  await loginDriver({ body, ip } as any, res, (e: unknown) => { err = e; });
  assert.equal(err, undefined, `handler errored: ${err}`);
  return res;
};

const driverRecord = (extra: Record<string, unknown> = {}) => ({
  _id: "d1", name: "D One", phone: "1", email: "d1@x.test", password: hash, status: "Active", driverStatus: "available", ...extra,
});

test("login fields that are not text are refused before any lookup", async () => {
  let lookups = 0;
  mock.method(Driver, "findOne", () => { lookups++; return query(driverRecord()); });
  const res = await login({ email: { $ne: null }, password: "right-pass" });
  assert.equal(res.code, 400);
  assert.equal(lookups, 0);
});

test("the email is matched without regard to letter case", async () => {
  const seen: Record<string, unknown> = {};
  const filters: unknown[] = [];
  mock.method(Driver, "findOne", (f: unknown) => { filters.push(f); return query(driverRecord(), seen); });
  const res = await login({ email: "  D1@X.Test ", password: "right-pass" });
  assert.equal(res.code, 200);
  assert.deepEqual(filters[0], { email: "d1@x.test" });
  assert.deepEqual(seen.collation, { locale: "en", strength: 2 });
});

test("an unknown email and a wrong password get the same answer", async () => {
  mock.method(Driver, "findOne", () => query(null));
  const unknown = await login({ email: "nobody@x.test", password: "whatever" });
  mock.method(Driver, "findOne", () => query(driverRecord()));
  const wrong = await login({ email: "d1@x.test", password: "wrong-pass" });
  assert.equal(unknown.code, 401);
  assert.equal(wrong.code, 401);
  assert.equal(unknown.body.message, wrong.body.message);
});

test("a suspended or retired driver cannot log in", async () => {
  for (const status of ["Suspended", "Inactive"]) {
    mock.method(Driver, "findOne", () => query(driverRecord({ status })));
    const res = await login({ email: `s-${status}@x.test`, password: "right-pass" });
    assert.equal(res.code, 403, status);
    assert.equal(res.body.token, undefined);
  }
});

test("repeated wrong passwords lock the email for a while", async () => {
  mock.method(Driver, "findOne", () => query(driverRecord()));
  for (let i = 0; i < 5; i++) {
    assert.equal((await login({ email: "lock@x.test", password: "wrong-pass" })).code, 401);
  }
  const locked = await login({ email: "lock@x.test", password: "right-pass" });
  assert.equal(locked.code, 429);
  assert.ok(Number(locked.headers["Retry-After"]) > 0);
});

const guard = async (user: unknown, driver: unknown) => {
  mock.method(Driver, "findById", () => query(driver));
  const res = fakeRes();
  let passed = false;
  await requireActiveDriver({ user } as any, res, () => { passed = true; });
  return { res, passed };
};

test("a token for a driver that was deleted is turned away", async () => {
  const { res, passed } = await guard({ id: "d1", role: "driver" }, null);
  assert.equal(passed, false);
  assert.equal(res.code, 401);
});

test("a token for a driver suspended after login is turned away", async () => {
  const { res, passed } = await guard({ id: "d1", role: "driver" }, { status: "Suspended" });
  assert.equal(passed, false);
  assert.equal(res.code, 401);
});

test("a non-driver token is refused by the driver app", async () => {
  const { res, passed } = await guard({ id: "a1", role: "admin" }, null);
  assert.equal(passed, false);
  assert.equal(res.code, 403);
});

test("an active driver passes", async () => {
  const { passed } = await guard({ id: "d1", role: "driver" }, { status: "Active" });
  assert.equal(passed, true);
});

test("the trip list asks only for what the app shows and puts the job being driven first", async () => {
  const seen: Record<string, unknown> = {};
  const booking = (id: string, tripStatus: string) => ({ _id: id, tripStatus, pickupLocations: [{}], dropoffLocations: [{}] });
  mock.method(Assignment, "exists", () => query({ _id: "x" }));
  mock.method(Assignment, "find", () => query([
    { _id: "a1", queueStatus: "active", truckNumber: "T", bookingId: booking("done", "offloading") },
    { _id: "a2", queueStatus: "active", truckNumber: "T", bookingId: booking("next", "") },
    { _id: "a3", queueStatus: "active", truckNumber: "T", bookingId: booking("driving", "loading") },
  ], seen));
  mock.method(Settlement, "find", () => query([{ bookingId: "done" }, { bookingId: "next" }, { bookingId: "driving" }]));
  mock.method(TripGap, "find", () => query([]));

  const res = fakeRes();
  await getDriverTrips({ user: { id: "d1", role: "driver" } } as any, res, (e: unknown) => { throw e; });

  assert.deepEqual(res.body.data.map((t: any) => t.booking._id), ["driving", "next", "done"]);
  const populate = seen.populate as any;
  for (const field of ["finalAmount", "advancePaid", "zraInvoiceNo", "timeline"]) {
    assert.ok(!String(populate.select).includes(field), `${field} must not be sent`);
  }
  assert.ok(String(populate.populate.select).includes("-_id"), "no client id");
  assert.ok(!String(populate.populate.select).includes("email"), "no client email");
});
