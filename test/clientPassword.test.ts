import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Client from "../src/models/Client.js";
import { loginClient, updateClientPassword } from "../src/controllers/clientController.js";

process.env.JWT_SECRET ||= "test-only-secret";

const fakeRes = () => {
  const res: any = { code: 200, body: undefined };
  res.status = (c: number) => { res.code = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  return res;
};

const SECRET = process.env.JWT_SECRET!;
let hash: string;
let saved: number;

const client = (id: string, mustChangePassword: boolean) => ({
  _id: id,
  email: `${id}@x.test`,
  password: hash,
  mustChangePassword,
  save: async () => { saved++; },
  toObject() { return { _id: id, email: `${id}@x.test`, mustChangePassword }; },
});

beforeEach(() => {
  mock.restoreAll();
  hash ??= bcrypt.hashSync("temp-pass-1", 4);
  saved = 0;
});

const change = async (id: string, opts: { token?: string; ip?: string; newPassword?: string } = {}) => {
  const res = fakeRes();
  let err: unknown;
  await updateClientPassword(
    {
      params: { id },
      body: { newPassword: opts.newPassword ?? "new-pass-123" },
      headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
      ip: opts.ip ?? "9.9.9.9",
    } as any,
    res,
    (e: unknown) => { err = e; }
  );
  assert.equal(err, undefined, `handler errored: ${err}`);
  return res;
};

test("without a login, a stranger cannot set a client's password", async () => {
  mock.method(Client, "findById", async () => client("c1", true));
  const res = await change("c1");
  assert.equal(res.code, 401);
  assert.equal(saved, 0);
});

test("the first-login screen can set the password right after logging in with the temporary one", async () => {
  mock.method(Client, "findOne", async () => client("c2", true));
  mock.method(Client, "findById", async () => client("c2", true));
  const loginRes = fakeRes();
  await loginClient({ body: { identifier: "c2@x.test", password: "temp-pass-1" }, ip: "7.7.7.7" } as any, loginRes, () => {});
  assert.equal(loginRes.code, 200);

  assert.equal((await change("c2", { ip: "8.8.8.8" })).code, 401, "other address");
  assert.equal((await change("c2", { ip: "7.7.7.7" })).code, 200);
  assert.equal(saved, 1);
  assert.equal((await change("c2", { ip: "7.7.7.7" })).code, 401, "one change only");
});

test("a client who already set their password needs their own login to change it", async () => {
  mock.method(Client, "findById", async () => client("c3", false));
  const own = jwt.sign({ id: "c3", role: "client" }, SECRET);
  const other = jwt.sign({ id: "c4", role: "client" }, SECRET);
  const driver = jwt.sign({ id: "c3", role: "driver" }, SECRET);
  assert.equal((await change("c3", { token: other })).code, 403);
  assert.equal((await change("c3", { token: driver })).code, 403);
  assert.equal((await change("c3", { token: own })).code, 200);
});

test("an admin may reset a client's password", async () => {
  mock.method(Client, "findById", async () => client("c5", false));
  const admin = jwt.sign({ id: "a1", role: "admin" }, SECRET);
  assert.equal((await change("c5", { token: admin })).code, 200);
});

test("a password shorter than the web's minimum is refused", async () => {
  mock.method(Client, "findById", async () => client("c6", false));
  const own = jwt.sign({ id: "c6", role: "client" }, SECRET);
  assert.equal((await change("c6", { token: own, newPassword: "short" })).code, 400);
  assert.equal(saved, 0);
});

test("repeated wrong passwords lock a client login for a while", async () => {
  mock.method(Client, "findOne", async () => client("c7", false));
  const attempt = async (password: string) => {
    const res = fakeRes();
    await loginClient({ body: { identifier: "Lock@X.test", password }, ip: "1.2.3.4" } as any, res, (e: unknown) => { throw e; });
    return res.code;
  };
  for (let i = 0; i < 5; i++) assert.equal(await attempt("wrong-pass"), 401);
  assert.equal(await attempt("temp-pass-1"), 429, "locked even with the right password");
});
