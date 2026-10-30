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
