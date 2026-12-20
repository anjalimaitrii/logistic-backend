import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDriverReceipt } from "../src/lib/driverReceipt.js";

const ok = (input: unknown) => {
  const r = parseDriverReceipt(input as any);
  assert.equal(r.ok, true, `expected ok, got ${JSON.stringify(r)}`);
  return r as Extract<typeof r, { ok: true }>;
};

const refused = (input: unknown, pattern: RegExp) => {
  const r = parseDriverReceipt(input as any);
  assert.equal(r.ok, false, `expected refusal for ${JSON.stringify(input)}`);
  if (!r.ok) assert.match(r.message, pattern);
};

test("a missing receipt is an empty one", () => {
  const r = ok({});
  assert.deepEqual(r.deliveryOrders, []);
  assert.deepEqual(r.damages, []);
  assert.deepEqual(r.attachments, []);
});

test("POD numbers are trimmed, blanks and repeats dropped", () => {
  const r = ok({ deliveryOrders: [" POD-1 ", "", "POD-1", "POD-2"] });
  assert.deepEqual(r.deliveryOrders, ["POD-1", "POD-2"]);
});

test("a POD list that is not text is refused", () => {
  refused({ deliveryOrders: [{ $gt: "" }] }, /POD/);
  refused({ deliveryOrders: "POD-1" }, /POD/);
});

test("damage amounts may come as numbers or numeric text", () => {
  const r = ok({ damages: [{ quantity: "2 bags", amount: 1500 }, { quantity: "1 box", amount: "250.5" }, { quantity: "torn", amount: "" }] });
  assert.deepEqual(r.damages, [
    { quantity: "2 bags", amount: 1500 },
    { quantity: "1 box", amount: 250.5 },
    { quantity: "torn" },
  ]);
});

test("a damage amount that is not a number is a 400, not a crash", () => {
  refused({ damages: [{ quantity: "2 bags", amount: "abc" }] }, /amount/i);
  refused({ damages: [{ quantity: "2 bags", amount: -5 }] }, /amount/i);
});

test("an amount without a quantity is refused instead of silently dropped", () => {
  refused({ damages: [{ quantity: " ", amount: 700 }] }, /quantity/i);
});

test("an empty damage row is skipped", () => {
  assert.deepEqual(ok({ damages: [{ quantity: "", amount: "" }] }).damages, []);
});

test("attachments accept the old bare-URL shape and keep only web links", () => {
  const r = ok({ attachments: ["https://s3/x.jpg", { name: "y.pdf", url: "https://s3/y.pdf", size: 3, type: "application/pdf" }, "javascript:alert(1)", { url: 5 }] });
  assert.deepEqual(r.attachments, [
    { name: "x.jpg", url: "https://s3/x.jpg" },
    { name: "y.pdf", url: "https://s3/y.pdf", size: 3, type: "application/pdf" },
  ]);
});
