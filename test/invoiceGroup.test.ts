import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceGroupProblem, type GroupCandidate } from "../src/lib/invoiceGroup.js";

const trip = (over: Partial<GroupCandidate> = {}): GroupCandidate => ({
  label: "TRIP-001",
  partyKey: "company-a",
  tripStatus: "completed",
  withTax: true,
  finalAmount: 10_000,
  ...over,
});

test("two finished, billed, taxed trips of one company can be combined", () => {
  assert.equal(invoiceGroupProblem(2, [trip(), trip({ label: "TRIP-002" })]), null);
});

test("a single trip is not a combined invoice", () => {
  assert.match(invoiceGroupProblem(1, [trip()]) || "", /at least two/i);
});

test("a trip that no longer exists is refused", () => {
  assert.match(invoiceGroupProblem(3, [trip(), trip({ label: "TRIP-002" })]) || "", /no longer exist/i);
});

test("trips of different companies cannot share an invoice", () => {
  assert.match(
    invoiceGroupProblem(2, [trip(), trip({ label: "TRIP-002", partyKey: "company-b" })]) || "",
    /same company/i
  );
});

test("a trip with no company or client cannot be grouped", () => {
  assert.match(invoiceGroupProblem(2, [trip({ partyKey: "" }), trip({ label: "TRIP-002", partyKey: "" })]) || "", /same company/i);
});

test("an unfinished trip is named in the refusal", () => {
  assert.match(
    invoiceGroupProblem(2, [trip(), trip({ label: "TRIP-007", tripStatus: "returning" })]) || "",
    /TRIP-007.*not completed/i
  );
});

test("a delivered trip counts as finished", () => {
  assert.equal(invoiceGroupProblem(2, [trip(), trip({ label: "TRIP-002", tripStatus: "delivered" })]), null);
});

test("a cash (no tax) trip is refused", () => {
  assert.match(
    invoiceGroupProblem(2, [trip(), trip({ label: "TRIP-009", withTax: false })]) || "",
    /TRIP-009.*cash/i
  );
});

test("a trip without a final amount is refused", () => {
  assert.match(
    invoiceGroupProblem(2, [trip(), trip({ label: "TRIP-004", finalAmount: 0 })]) || "",
    /TRIP-004.*final amount/i
  );
});
