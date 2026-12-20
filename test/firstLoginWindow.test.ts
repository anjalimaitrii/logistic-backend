import { test } from "node:test";
import assert from "node:assert/strict";
import { FirstLoginWindow } from "../src/lib/firstLoginWindow.js";

const clock = () => {
  let t = 5_000_000;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
};

test("no window is open until the temporary password was used to log in", () => {
  const w = new FirstLoginWindow(600_000, clock().now);
  assert.equal(w.consume("c1", "1.1.1.1"), false);
});

test("a fresh first login opens one password change from the same address", () => {
  const w = new FirstLoginWindow(600_000, clock().now);
  w.open("c1", "1.1.1.1");
  assert.equal(w.consume("c1", "2.2.2.2"), false, "other address");
  assert.equal(w.consume("c2", "1.1.1.1"), false, "other client");
  assert.equal(w.consume("c1", "1.1.1.1"), true);
  assert.equal(w.consume("c1", "1.1.1.1"), false, "used once only");
});

test("the window closes after its time", () => {
  const c = clock();
  const w = new FirstLoginWindow(600_000, c.now);
  w.open("c1", "1.1.1.1");
  c.advance(600_001);
  assert.equal(w.consume("c1", "1.1.1.1"), false);
});
