/**
 * The empty runs a driver sees in a trip's route, in the same places the web job
 * view draws them: dispatch legs before the first pickup, every other saved leg
 * after the last drop.
 *
 * Two sources:
 *  - legs the accountant saved on the trip's settlement (extraLegs);
 *  - the empty interval between two trips of the truck (TripGap), straight from
 *    the gap so the driver sees it before the accountant has saved anything.
 *    Unclaimed, it belongs to the earlier trip — the truck drives it to finish
 *    that trip. Claimed, it belongs to whichever trip claimed it: at the end of
 *    the earlier one, or before the pickup of the next one.
 *
 * No money: a driver needs where to drive, not what it costs.
 */

export type DriverEmptyLeg = {
  place: "before" | "after";
  // dispatch = from the yard to the first pickup (the trip starts there, as on
  // the web's Trip Start); transit = between two jobs; return = back to the yard.
  kind: "dispatch" | "transit" | "return";
  label: string;
  from: string;
  to: string;
};

type SavedLeg = { kind?: string; from?: string; to?: string; gapId?: unknown };
type Gap = {
  _id: unknown;
  prevBookingId: unknown;
  nextBookingId: unknown;
  fromLabel?: string;
  toLabel?: string;
  status?: string;
  claimedByBookingId?: unknown;
};

const id = (v: unknown) => (v === undefined || v === null ? "" : String((v as any)?._id ?? v));

const kindOf = (kind?: string): DriverEmptyLeg["kind"] =>
  kind === "dispatch" ? "dispatch" : kind === "return" || kind === "trimmedReturn" ? "return" : "transit";

// The web job view's names for these legs.
const LABELS: Record<DriverEmptyLeg["kind"], string> = {
  dispatch: "Empty · Dispatch",
  transit: "Empty · Transit",
  return: "Empty · Return",
};

export function driverEmptyLegs(opts: { bookingId: string; extraLegs?: SavedLeg[]; gaps?: Gap[] }): DriverEmptyLeg[] {
  const bookingId = id(opts.bookingId);
  const before: DriverEmptyLeg[] = [];
  const after: DriverEmptyLeg[] = [];
  const savedGapIds = new Set<string>();

  for (const leg of opts.extraLegs || []) {
    const from = String(leg.from || "").trim();
    const to = String(leg.to || "").trim();
    if (leg.gapId) savedGapIds.add(id(leg.gapId));
    if (!from && !to) continue;
    const kind = kindOf(leg.kind);
    (kind === "dispatch" ? before : after).push({ place: kind === "dispatch" ? "before" : "after", kind, label: LABELS[kind], from, to });
  }

  for (const gap of opts.gaps || []) {
    if (savedGapIds.has(id(gap._id))) continue;
    const from = String(gap.fromLabel || "").trim();
    const to = String(gap.toLabel || "").trim();
    if (!from && !to) continue;

    const claimer = gap.status === "claimed" ? id(gap.claimedByBookingId) : "";
    const owner = claimer || id(gap.prevBookingId); // unclaimed → the earlier trip drives it
    if (owner !== bookingId) continue;

    const isNextTrip = id(gap.nextBookingId) === bookingId;
    (isNextTrip ? before : after).push({ place: isNextTrip ? "before" : "after", kind: "transit", label: LABELS.transit, from, to });
  }

  return [...before, ...after];
}
