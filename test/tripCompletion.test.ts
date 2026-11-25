import { test } from "node:test";
import assert from "node:assert/strict";
import { isTripCompleted, hasPodNumber, isCompletedJob } from "../src/lib/tripCompletion.js";

test("completed is completed", () => {
  assert.equal(isTripCompleted({ tripStatus: "completed" }), true);
});

test("delivered is completed", () => {
  assert.equal(isTripCompleted({ tripStatus: "delivered" }), true);
});

test("case and padding do not matter", () => {
  assert.equal(isTripCompleted({ tripStatus: " Completed " }), true);
});

test("returning is NOT completed, even mid-reassignment", () => {
  assert.equal(isTripCompleted({ tripStatus: "returning" }), false);
});

test("offloading is not completed", () => {
  assert.equal(isTripCompleted({ tripStatus: "offloading" }), false);
});

test("a trip that never started is not completed", () => {
  assert.equal(isTripCompleted({}), false);
});

test("a POD number counts only when it is not blank", () => {
  assert.equal(hasPodNumber({ deliveryOrders: ["POD-17"] }), true);
  assert.equal(hasPodNumber({ deliveryOrders: ["", "  "] }), false);
  assert.equal(hasPodNumber({ deliveryOrders: [] }), false);
  assert.equal(hasPodNumber({}), false);
});

test("a finished trip without a POD number is not a Completed Job yet", () => {
  // It waits on Jobs and gets no INV/CASH id until the POD is filled in.
  assert.equal(isCompletedJob({ tripStatus: "completed", deliveryOrders: [] }), false);
  assert.equal(isCompletedJob({ tripStatus: "completed", deliveryOrders: [""] }), false);
});

test("a finished trip with a POD number is a Completed Job", () => {
  assert.equal(isCompletedJob({ tripStatus: "completed", deliveryOrders: ["POD-17"] }), true);
  assert.equal(isCompletedJob({ tripStatus: "delivered", deliveryOrders: ["POD-17"] }), true);
});

test("a POD number alone does not complete a running trip", () => {
  // Filled at offloading or while returning: the trip still has to finish.
  assert.equal(isCompletedJob({ tripStatus: "offloading", deliveryOrders: ["POD-17"] }), false);
  assert.equal(isCompletedJob({ tripStatus: "returning", deliveryOrders: ["POD-17"] }), false);
});

test("legacy bookings marked delivered on status still count", () => {
  assert.equal(isCompletedJob({ status: "delivered", deliveryOrders: ["POD-17"] }), true);
});
