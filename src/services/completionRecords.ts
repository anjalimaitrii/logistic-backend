import Invoice from "../models/Invoice.js";
import Cash from "../models/Cash.js";
import Booking from "../models/Booking.js";
import { isCompletedJob } from "../lib/tripCompletion.js";

// Next id based on the latest existing record — mirrors how tripId works, so
// deleting all records restarts the sequence from 001 (e.g. INV-001 / CASH-001).
async function nextId(Model: any, idField: string, prefix: string): Promise<string> {
  const last = await Model.findOne().sort({ createdAt: -1 }).select(idField);
  let n = 1;
  const lastId = last?.[idField];
  if (lastId) {
    const num = parseInt(String(lastId).replace(new RegExp(`${prefix}-`, "i"), ""), 10);
    if (!isNaN(num)) n = num + 1;
  }
  return `${prefix}-${String(n).padStart(3, "0")}`;
}

// File the booking into the right ledger once it is a Completed Job:
//   with tax    → Invoice (INV-001, INV-002…)
//   without tax → Cash    (CASH-001, CASH-002…)
// Safe to call after any change to a trip: it reads the booking fresh, does
// nothing until the trip is finished with a POD number, and files at most once
// (bookingId is unique). So it runs both on completion and when the POD number
// is filled in afterwards — whichever comes last gives the trip its id.
export async function fileCompletedBooking(bookingRef: any): Promise<void> {
  if (!bookingRef?._id) return;

  // The caller's copy may be partial or stale (a POD saved a moment earlier on
  // another request), so the decision is made on what the database holds.
  const booking: any = await Booking.findById(bookingRef._id)
    .select("tripStatus status deliveryOrders withTax clientId tripId")
    .lean();
  if (!booking || !isCompletedJob(booking)) return;

  const isCash = booking.withTax === false;
  const Model: any = isCash ? Cash : Invoice;
  const idField = isCash ? "cashId" : "invoiceId";
  const prefix = isCash ? "CASH" : "INV";

  // Already filed → skip (dedup)
  const existing = await Model.findOne({ bookingId: booking._id });
  if (existing) return;

  const newId = await nextId(Model, idField, prefix);

  await Model.create({
    [idField]: newId,
    bookingId: booking._id,
    clientId: booking.clientId?._id || booking.clientId || null,
    tripId: booking.tripId || "",
    withTax: booking.withTax !== false,
  });
}
