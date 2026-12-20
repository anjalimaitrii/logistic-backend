/**
 * What a driver may set from the driver app, and when.
 *
 * The driver walks the cargo part of the trip only — the same ids, in the same
 * order, as the web job view builds (see tripStatus.ts for the full lifecycle):
 *
 *   started → arrived → loading → departed (per pickup) → reached → offloading (per drop)
 *
 * The final leg (returning / repositioning) and completion belong to the fleet
 * team: they are set from the web panel, never from a phone.
 *
 * Steps go forward one at a time; asking again for the step the trip is
 * already at is a retry (the phone lost the reply) and succeeds without a
 * second write. The one exception to "one at a time" is an arrival step: the
 * Play Store build 1.0.2 has no "arrived" button and goes started → loading,
 * so a single arrived / arrived_n may be skipped until every phone is updated.
 */

const FLEET_OWNED = ["returning", "repositioning", "completed"];
const ARRIVAL = /^arrived(_\d+)?$/;

const norm = (s?: string) => (s || "").trim().toLowerCase();

/** The driver's steps for a trip with these stop counts. Empty stop lists count as one, as on the web. */
export function driverSteps(pickupCount: number, dropoffCount: number): string[] {
  const pickups = Math.max(1, pickupCount);
  const drops = Math.max(1, dropoffCount);
  const multi = pickups > 1 || drops > 1;
  const id = (base: string, i: number) => (multi ? `${base}_${i + 1}` : base);

  const steps = ["started"];
  for (let i = 0; i < pickups; i++) steps.push(id("arrived", i), id("loading", i), id("departed", i));
  for (let i = 0; i < drops; i++) steps.push(id("reached", i), id("offloading", i));
  return steps;
}

export type DriverStepCheck =
  // `repeat`: the trip is already at this step — a retry after a lost reply.
  | { ok: true; step: string; repeat?: true }
  | { ok: false; status: 400 | 409; message: string };

const FLEET_LABELS: Record<string, string> = {
  returning: "Returning",
  repositioning: "Repositioning",
  completed: "Completed",
};

/**
 * The web job view's label for a status: "Trip Start", "Reached Pickup", …
 * on a one-stop trip; "A · Arrived", "C · Offloaded", … with more stops
 * (pickups take the first letters, drops the next ones). Anything a driver
 * has not reached yet reads as "Not started".
 */
export function driverStepLabel(status: string | undefined, pickupCount: number, dropoffCount: number): string {
  const s = norm(status);
  if (FLEET_LABELS[s]) return FLEET_LABELS[s];
  const pickups = Math.max(1, pickupCount);
  const drops = Math.max(1, dropoffCount);
  const steps = driverSteps(pickups, drops);
  if (!steps.includes(s)) return "Not started";
  if (s === "started") return "Trip Start";

  const [base, n] = s.split("_");
  if (!n) {
    return ({ arrived: "Reached Pickup", loading: "Loading", departed: "Departed", reached: "Reached", offloading: "Offloaded" } as Record<string, string>)[base];
  }
  const i = Number(n) - 1;
  const isPickup = ["arrived", "loading", "departed"].includes(base);
  const letter = String.fromCharCode(65 + (isPickup ? i : pickups + i));
  const word = ({ arrived: "Arrived", loading: "Load", departed: "Depart", reached: "Reached", offloading: "Offloaded" } as Record<string, string>)[base];
  return `${letter} · ${word}`;
}

/** Started and not yet past its last drop: the truck is carrying this trip's cargo. */
export function isRunningCargo(status: string | undefined, pickupCount: number, dropoffCount: number): boolean {
  const steps = driverSteps(pickupCount, dropoffCount);
  const idx = steps.indexOf(norm(status));
  return idx !== -1 && idx < steps.length - 1;
}

/**
 * Order of a driver's active jobs: the one being driven, then the next job to
 * start, then trips whose cargo is off (waiting for the fleet team). The app
 * shows the first, so this is what the driver sees.
 */
export function driverTripRank(status: string | undefined, pickupCount: number, dropoffCount: number): number {
  if (isRunningCargo(status, pickupCount, dropoffCount)) return 0;
  const s = norm(status);
  const notStarted = !driverSteps(pickupCount, dropoffCount).includes(s) && !FLEET_LABELS[s];
  return notStarted ? 1 : 2;
}

/**
 * May a driver move a trip from `current` to `requested`?
 * 400 = not a step a driver can ever set; 409 = a real step, but not the next one.
 */
export function checkDriverStep(
  current: string | undefined,
  requested: string | undefined,
  pickupCount: number,
  dropoffCount: number
): DriverStepCheck {
  const steps = driverSteps(pickupCount, dropoffCount);
  const req = norm(requested);
  const cur = norm(current);

  const reqIdx = steps.indexOf(req);
  if (reqIdx === -1) {
    return { ok: false, status: 400, message: "This step can't be set from the driver app." };
  }
  if (FLEET_OWNED.includes(cur)) {
    return { ok: false, status: 409, message: "This trip is with the fleet team now." };
  }

  // Blank, "pending" or anything unknown reads as "not started" — the web does the same.
  const curIdx = steps.indexOf(cur);
  if (curIdx !== -1 && reqIdx === curIdx) return { ok: true, step: req, repeat: true };
  const isNext = reqIdx === curIdx + 1;
  const skipsOnlyAnArrival = reqIdx === curIdx + 2 && ARRIVAL.test(steps[curIdx + 1]);
  if (isNext || skipsOnlyAnArrival) return { ok: true, step: req };

  return {
    ok: false,
    status: 409,
    message: `This trip is now at "${driverStepLabel(cur, pickupCount, dropoffCount)}". Refresh and try again.`,
  };
}
