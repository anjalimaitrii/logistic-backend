/**
 * May a queued job become the driver's active trip right now?
 *
 * A job assigned to a busy driver is queued. Approval used to change nothing
 * else, so a job approved AFTER the driver had already finished their previous
 * trip stayed queued for good: the driver app shows only active, approved trips,
 * and the only other promotion path (promoteNextForDriver) runs on completion,
 * which had already happened. The driver saw "No active job" while ops saw the
 * job assigned and approved.
 *
 * All four must hold:
 *  - the job is queued (an active or completed one has nothing to promote);
 *  - it is approved (the driver app never shows an unapproved trip);
 *  - the driver holds no other active trip (that one finishes first, and its
 *    completion promotes this job through promoteNextForDriver);
 *  - it is first in the driver's queue (same order promoteNextForDriver uses).
 */
export type ActivationDecision =
  | { activate: true }
  | { activate: false; reason: string };

export function queuedJobActivation(opts: {
  queueStatus?: string;
  approved: boolean;
  driverHasActiveTrip: boolean;
  isNextInQueue: boolean;
}): ActivationDecision {
  const { queueStatus, approved, driverHasActiveTrip, isNextInQueue } = opts;
  if ((queueStatus || "").trim().toLowerCase() !== "queued") {
    return { activate: false, reason: "not queued" };
  }
  if (!approved) return { activate: false, reason: "not approved yet" };
  if (driverHasActiveTrip) {
    return { activate: false, reason: "driver is still on another trip" };
  }
  if (!isNextInQueue) {
    return { activate: false, reason: "another queued trip is ahead of it" };
  }
  return { activate: true };
}
