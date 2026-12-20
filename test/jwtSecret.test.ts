import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { jwtSecret } from "../src/lib/jwtSecret.js";
import { requireAuth } from "../src/middleware/auth.js";

const withSecret = async (value: string | undefined, fn: () => unknown) => {
  const saved = process.env.JWT_SECRET;
  if (value === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = value;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = saved;
  }
};

const fakeRes = () => {
  const res: any = { code: 200 };
  res.status = (c: number) => { res.code = c; return res; };
  res.json = () => res;
  return res;
};

test("there is no built-in signing key: a missing one is an error", async () => {
  await withSecret(undefined, () => assert.throws(() => jwtSecret(), /JWT_SECRET/));
  await withSecret("", () => assert.throws(() => jwtSecret(), /JWT_SECRET/));
  await withSecret("s3cret", () => assert.equal(jwtSecret(), "s3cret"));
});

test("a token signed with the old public fallback string is never accepted", async () => {
  const forged = jwt.sign({ id: "a1", role: "admin" }, "fallback_secret");
  await withSecret(undefined, () => {
    const res = fakeRes();
    let passed = false;
    requireAuth({ headers: { authorization: `Bearer ${forged}` } } as any, res, () => { passed = true; });
    assert.equal(passed, false);
    assert.equal(res.code, 401);
  });
});
