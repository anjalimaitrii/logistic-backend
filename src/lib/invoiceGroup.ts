import { isTripCompleted } from "./tripCompletion.js";

/** What a trip must show to go on a combined invoice. */
export interface GroupCandidate {
  label: string; // TRIP-xxx, named in refusals
  // The company the trip was for — or the client, for one with no company. One
  // invoice is addressed to one party.
  partyKey: string;
  tripStatus?: string;
  withTax?: boolean;
  finalAmount?: number;
}

/**
 * Why these trips cannot share one invoice, or null when they can. `requested`
 * is how many were asked for, so a trip deleted since the page loaded is caught.
 *
 * A combined invoice lists trips already billed one by one, so each must be
 * finished, carry its final amount, and be a tax invoice — cash trips are filed
 * separately and never reach an invoice.
 */
export function invoiceGroupProblem(requested: number, trips: GroupCandidate[]): string | null {
  if (requested < 2) return "Select at least two trips for a combined invoice.";
  if (trips.length !== requested) return "Some of these trips no longer exist. Reload and try again.";

  const party = trips[0].partyKey;
  if (!party || trips.some((t) => t.partyKey !== party)) {
    return "A combined invoice can only hold trips of the same company.";
  }
  for (const t of trips) {
    if (!isTripCompleted(t)) return `${t.label} is not completed yet.`;
    if (t.withTax === false) return `${t.label} is a cash (no tax) trip and has no invoice.`;
    if (!(Number(t.finalAmount) > 0)) return `${t.label} has no final amount yet.`;
  }
  return null;
}
