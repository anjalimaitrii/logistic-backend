/**
 * The offloading receipt a driver sends with the LAST drop: POD/DO numbers,
 * damages ("the remarks") and uploaded documents. Checked here so bad input is
 * a clear 400 instead of a Mongoose cast error (500), and so nothing that is
 * not a web link ends up stored as a document.
 *
 * Driver app builds up to 1.0.2 send attachments as bare URL strings; the
 * Booking schema wants {name, url, size?, type?}. Both shapes are accepted.
 */

export type ReceiptDamage = { quantity: string; amount?: number };
export type ReceiptAttachment = { name: string; url: string; size?: number; type?: string };

export type DriverReceipt =
  | { ok: true; deliveryOrders: string[]; damages: ReceiptDamage[]; attachments: ReceiptAttachment[] }
  | { ok: false; message: string };

const MAX_ITEMS = 50;
const MAX_TEXT = 200;

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

const fileNameFromUrl = (url: string): string => {
  const last = url.split("?")[0].split("/").pop() || "attachment";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

const isWebLink = (url: string) => /^https?:\/\//i.test(url);

export function parseDriverReceipt(input: {
  deliveryOrders?: unknown;
  damages?: unknown;
  attachments?: unknown;
}): DriverReceipt {
  // POD / DO numbers
  const deliveryOrders: string[] = [];
  if (!isBlank(input.deliveryOrders)) {
    if (!Array.isArray(input.deliveryOrders) || input.deliveryOrders.length > MAX_ITEMS) {
      return { ok: false, message: "POD numbers must be a list of text." };
    }
    for (const raw of input.deliveryOrders) {
      if (typeof raw !== "string" && typeof raw !== "number") {
        return { ok: false, message: "POD numbers must be a list of text." };
      }
      const pod = String(raw).trim().slice(0, MAX_TEXT);
      if (pod && !deliveryOrders.includes(pod)) deliveryOrders.push(pod);
    }
  }

  // Damages
  const damages: ReceiptDamage[] = [];
  if (!isBlank(input.damages)) {
    if (!Array.isArray(input.damages) || input.damages.length > MAX_ITEMS) {
      return { ok: false, message: "Damages must be a list." };
    }
    for (const raw of input.damages) {
      if (!raw || typeof raw !== "object") return { ok: false, message: "Damages must be a list." };
      const { quantity, amount } = raw as { quantity?: unknown; amount?: unknown };
      if (!isBlank(quantity) && typeof quantity !== "string" && typeof quantity !== "number") {
        return { ok: false, message: "Each damage needs its quantity as text." };
      }
      const qty = isBlank(quantity) ? "" : String(quantity).trim().slice(0, MAX_TEXT);

      let amt: number | undefined;
      if (!isBlank(amount)) {
        const n = typeof amount === "number" ? amount : typeof amount === "string" ? Number(amount.trim()) : NaN;
        if (!Number.isFinite(n) || n < 0) {
          return { ok: false, message: "Damage amount must be a number of 0 or more." };
        }
        amt = n;
      }

      if (!qty && amt === undefined) continue; // an empty row
      if (!qty) return { ok: false, message: "Enter the quantity for each damage that has an amount." };
      damages.push(amt === undefined ? { quantity: qty } : { quantity: qty, amount: amt });
    }
  }

  // Documents
  const attachments: ReceiptAttachment[] = [];
  if (Array.isArray(input.attachments)) {
    for (const a of input.attachments.slice(0, MAX_ITEMS)) {
      if (typeof a === "string") {
        const url = a.trim();
        if (isWebLink(url)) attachments.push({ name: fileNameFromUrl(url), url });
      } else if (a && typeof a === "object" && typeof (a as any).url === "string" && isWebLink((a as any).url.trim())) {
        const { name, url, size, type } = a as any;
        const clean: ReceiptAttachment = { name: typeof name === "string" && name.trim() ? name.trim() : fileNameFromUrl(url), url: url.trim() };
        if (typeof size === "number" && Number.isFinite(size)) clean.size = size;
        if (typeof type === "string" && type) clean.type = type;
        attachments.push(clean);
      }
    }
  }

  return { ok: true, deliveryOrders, damages, attachments };
}
