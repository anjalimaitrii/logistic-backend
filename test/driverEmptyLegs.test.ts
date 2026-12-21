import { test } from "node:test";
import assert from "node:assert/strict";
import { driverEmptyLegs } from "../src/lib/driverEmptyLegs.js";

const TRIP1 = "t1";
const TRIP2 = "t2";
const gap = (extra: Record<string, unknown> = {}) => ({
  _id: "g1", prevBookingId: TRIP1, nextBookingId: TRIP2, fromLabel: "Kabwe", toLabel: "Serenje", status: "unattributed", ...extra,
});

test("an empty leg nobody has claimed yet shows at the end of the earlier trip", () => {
  assert.deepEqual(driverEmptyLegs({ bookingId: TRIP1, gaps: [gap()] }), [
    { place: "after", kind: "transit", label: "Empty · Transit", from: "Kabwe", to: "Serenje" },
  ]);
  assert.deepEqual(driverEmptyLegs({ bookingId: TRIP2, gaps: [gap()] }), []);
});

test("a leg claimed by the earlier trip stays at its end; claimed by the next trip it moves before that trip's pickup", () => {
  const byTrip1 = gap({ status: "claimed", claimedByBookingId: TRIP1 });
  assert.equal(driverEmptyLegs({ bookingId: TRIP1, gaps: [byTrip1] })[0].place, "after");
  assert.deepEqual(driverEmptyLegs({ bookingId: TRIP2, gaps: [byTrip1] }), []);

  const byTrip2 = gap({ status: "claimed", claimedByBookingId: TRIP2 });
  assert.deepEqual(driverEmptyLegs({ bookingId: TRIP1, gaps: [byTrip2] }), []);
  assert.deepEqual(driverEmptyLegs({ bookingId: TRIP2, gaps: [byTrip2] }), [
    { place: "before", kind: "transit", label: "Empty · Transit", from: "Kabwe", to: "Serenje" },
  ]);
});

test("legs the accountant saved show like the web: dispatch before the pickups, the rest after the drops", () => {
  const legs = driverEmptyLegs({
    bookingId: TRIP1,
    extraLegs: [
      { kind: "return", from: "Kabwe", to: "Lusaka" },
      { kind: "dispatch", from: "Lusaka", to: "Kabwe" },
      { kind: "transit", from: "Kabwe", to: "Serenje", gapId: "g1" },
    ],
    gaps: [gap({ status: "claimed", claimedByBookingId: TRIP1 })],
  });
  assert.deepEqual(legs, [
    { place: "before", kind: "dispatch", label: "Empty · Dispatch", from: "Lusaka", to: "Kabwe" },
    { place: "after", kind: "return", label: "Empty · Return", from: "Kabwe", to: "Lusaka" },
    { place: "after", kind: "transit", label: "Empty · Transit", from: "Kabwe", to: "Serenje" },
  ], "the saved transit leg is not listed twice");
});

test("a saved leg with no places at all is left out; ids are compared as text", () => {
  assert.deepEqual(driverEmptyLegs({ bookingId: TRIP1, extraLegs: [{ kind: "transit", from: "", to: "" }] }), []);
  const objectIds = gap({ prevBookingId: { toString: () => TRIP1 }, nextBookingId: { toString: () => TRIP2 } });
  assert.equal(driverEmptyLegs({ bookingId: TRIP1, gaps: [objectIds] }).length, 1);
});
