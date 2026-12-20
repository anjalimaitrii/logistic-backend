import { test } from "node:test";
import assert from "node:assert/strict";
import { LoginThrottle } from "../src/lib/loginThrottle.js";

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
};

test("a key is locked after too many failures, with the wait in seconds", () => {
  const c = clock();
  const th = new LoginThrottle({ maxFailures: 3, windowMs: 60_000, lockMs: 120_000 }, c.now);
  for (let i = 0; i < 3; i++) {
    assert.equal(th.check("k").allowed, true);
    th.fail("k");
  }
  const r = th.check("k");
  assert.equal(r.allowed, false);
  if (!r.allowed) assert.equal(r.retryAfterSec, 120);
});

test("the lock lifts after its time", () => {
  const c = clock();
  const th = new LoginThrottle({ maxFailures: 2, windowMs: 60_000, lockMs: 120_000 }, c.now);
  th.fail("k"); th.fail("k");
  c.advance(120_001);
  assert.equal(th.check("k").allowed, true);
});

test("failures older than the window do not count", () => {
  const c = clock();
  const th = new LoginThrottle({ maxFailures: 2, windowMs: 60_000, lockMs: 120_000 }, c.now);
  th.fail("k");
  c.advance(60_001);
  th.fail("k");
  assert.equal(th.check("k").allowed, true);
});

test("a successful login clears the key", () => {
  const c = clock();
  const th = new LoginThrottle({ maxFailures: 2, windowMs: 60_000, lockMs: 120_000 }, c.now);
  th.fail("k");
  th.succeed("k");
  th.fail("k");
  assert.equal(th.check("k").allowed, true);
});

test("keys are independent", () => {
  const c = clock();
  const th = new LoginThrottle({ maxFailures: 1, windowMs: 60_000, lockMs: 60_000 }, c.now);
  th.fail("a");
  assert.equal(th.check("a").allowed, false);
  assert.equal(th.check("b").allowed, true);
});
