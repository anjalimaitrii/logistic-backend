import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Booking from "../src/models/Booking.js";
import Client from "../src/models/Client.js";
import Assignment from "../src/models/Assignment.js";
import { getBookingById } from "../src/controllers/bookingController.js";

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
  return res;
};

// The booking belongs to client c1 of company co1.
beforeEach(() => {
  mock.restoreAll();
  mock.method(Booking, "findById", () => query({ _id: "b1", clientId: { _id: "c1", name: "One" }, toObject() { return this; } }));
  mock.method(Client, "findById", () => query({ _id: "c1", company: "co1" }));
  mock.method(Assignment, "find", () => query([]));
});

const read = async (user: unknown) => {
  const res = fakeRes();
  let err: unknown;
  await getBookingById({ params: { id: "b1" }, user } as any, res, (e: unknown) => { err = e; });
  if (err) throw err;
  return res;
};

test("a client cannot open another client's booking by its id", async () => {
  const res = await read({ id: "c9", role: "client", company: "co9" });
  assert.equal(res.code, 403);
  assert.equal(res.body.tripId, undefined);
});

test("a client without a company cannot open someone else's booking", async () => {
  const res = await read({ id: "c9", role: "client" });
  assert.equal(res.code, 403);
});

test("the owner, a colleague in the same company, and an admin can", async () => {
  for (const user of [
    { id: "c1", role: "client" },
    { id: "c2", role: "client", company: "co1" },
    { id: "a1", role: "admin" },
  ]) {
    const res = await read(user);
    assert.notEqual(res.code, 403, JSON.stringify(user));
  }
});
