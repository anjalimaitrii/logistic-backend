/**
 * The object key inside our bucket that a stored file link points at — or ""
 * when the link is to anywhere else, and so not ours to sign.
 */
export function s3KeyOf(url: string, bucket: string): string {
  try {
    const u = new URL(url);
    if (!u.hostname.startsWith(`${bucket}.s3.`)) return "";
    return decodeURIComponent(u.pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

/**
 * A file name as it was typed. Uploads read names as Latin-1, so a UTF-8 name
 * with anything beyond ASCII came out garbled ("–" became "â" and two control
 * characters). Re-read as UTF-8 only when that comes out clean — a name that
 * really is Latin-1 ("café") would break instead.
 */
export function repairFileName(name: string): string {
  if (!/[\u0080-ÿ]/.test(name)) return name;
  const fixed = Buffer.from(name, "latin1").toString("utf8");
  return fixed.includes("�") ? name : fixed;
}

const TYPES_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
};

const extensionOf = (path: string): string => {
  const last = path.split("?")[0].split("/").pop() || "";
  const dot = last.lastIndexOf(".");
  return dot === -1 ? "" : last.slice(dot + 1).toLowerCase();
};

/**
 * The type to show a stored attachment as. Driver app builds up to 1.0.2
 * uploaded without a content type, so their files were stored as
 * `application/octet-stream` (or nothing) and the POD viewer could not preview
 * them. Those are read from the file name, else the link; a real stored type
 * always wins.
 */
export function fileTypeFor(stored: string | undefined, name: string, url: string): string {
  const current = stored || "";
  if (current && current !== "application/octet-stream") return current;
  return TYPES_BY_EXTENSION[extensionOf(name)] || TYPES_BY_EXTENSION[extensionOf(url)] || current;
}
