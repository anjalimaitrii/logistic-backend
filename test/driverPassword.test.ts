import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import Driver from "../src/models/Driver.js";
import { loginDriver, changeDriverPassword } from "../src/controllers/driverAppController.js";
import { DEFAULT_DRIVER_PASSWORD } from "../src/lib/driverPassword.js";

process.env.JWT_SECRET ||= "test-only-secret";

const query = (value: unknown) => {
  const q: any = {
    select: () => q,
    lean: () => q,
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

let defaultHash: string;
let ownHash: string;
let flagged: unknown[];

beforeEach(() => {
  mock.restoreAll();
  defaultHash ??= bcrypt.hashSync(DEFAULT_DRIVER_PASSWORD, 4);
  ownHash ??= bcrypt.hashSync("my-own-pass", 4);
  flagged = [];
  mock.method(Driver, "updateOne", (...args: unknown[]) => { flagged.push(args); return query({}); });
});

let n = 0;
const login = async (password: string, hash: string, extra: Record<string, unknown> = {}) => {
  mock.method(Driver, "findOne", () => query({ _id: "d1", email: "d@x.test", password: hash, status: "Active", ...extra }));
  const res = fakeRes();
  await loginDriver({ body: { email: `pw${++n}@x.test`, password } } as any, res, (e: unknown) => { throw e; });
  return res;
};

test("logging in with the shared starting password asks for a new one, and remembers that", async () => {
  const res = await login(DEFAULT_DRIVER_PASSWORD, defaultHash);
  assert.equal(res.code, 200);
  assert.equal(res.body.driver.mustChangePassword, true);
  assert.deepEqual(flagged[0], [{ _id: "d1" }, { $set: { mustChangePassword: true } }]);
});

test("a driver on their own password is not asked", async () => {
  const res = await login("my-own-pass", ownHash);
  assert.equal(res.body.driver.mustChangePassword, false);
  assert.equal(flagged.length, 0);
});

const change = async (body: unknown, stored: Record<string, unknown>) => {
  const saved: any[] = [];
  const doc: any = { _id: "d1", password: stored.password, mustChangePassword: stored.mustChangePassword, save: async () => { saved.push({ password: doc.password, mustChangePassword: doc.mustChangePassword }); } };
  mock.method(Driver, "findById", () => doc);
  const res = fakeRes();
  await changeDriverPassword({ body, user: { id: "d1", role: "driver" } } as any, res, (e: unknown) => { throw e; });
  return { res, saved };
};

test("the new password needs the current one (403, so the app does not sign out)", async () => {
  const { res, saved } = await change({ currentPassword: "not-it", newPassword: "brand-new-1" }, { password: defaultHash, mustChangePassword: true });
  assert.equal(res.code, 403);
  assert.equal(saved.length, 0);
});

test("the new password must be 8+ characters and not the shared or current one", async () => {
  for (const newPassword of ["short", DEFAULT_DRIVER_PASSWORD, "my-own-pass", { $ne: 1 }]) {
    const { res, saved } = await change({ currentPassword: "my-own-pass", newPassword }, { password: ownHash, mustChangePassword: false });
    assert.equal(res.code, 400, JSON.stringify(newPassword));
    assert.equal(saved.length, 0);
  }
});

test("a good new password is saved and the request to change it is cleared", async () => {
  const { res, saved } = await change({ currentPassword: DEFAULT_DRIVER_PASSWORD, newPassword: "brand-new-1" }, { password: defaultHash, mustChangePassword: true });
  assert.equal(res.code, 200);
  assert.deepEqual(saved, [{ password: "brand-new-1", mustChangePassword: false }]);
});
