// A trip is finished when its own status says so — never because a later job
// was queued behind it. Under CR-VL-001 a trip stays live while it drives the
// empty leg to its next pickup, so a queued successor proves nothing.
export function isTripCompleted(booking: { tripStatus?: string }): boolean {
  const ts = (booking.tripStatus || "").trim().toLowerCase();
  return ts === "completed" || ts === "delivered";
}

// The POD number(s) are stored as deliveryOrders; blank entries do not count.
export function hasPodNumber(booking: { deliveryOrders?: unknown[] }): boolean {
  return (booking.deliveryOrders || []).some((d) => String(d ?? "").trim() !== "");
}

// A Completed Job is a finished trip that also carries a POD number. Until it
// has one it stays on Jobs and gets no INV/CASH id. A legacy booking may hold
// "delivered" on `status` with no tripStatus at all.
export function isCompletedJob(booking: {
  tripStatus?: string;
  status?: string;
  deliveryOrders?: unknown[];
}): boolean {
  return isTripCompleted({ tripStatus: booking.tripStatus || booking.status }) && hasPodNumber(booking);
}
