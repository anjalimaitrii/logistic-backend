/**
 * Folders an upload may go to. The web panel and the driver app only ever send
 * POD and job documents; taking the folder straight from the request let a
 * caller write anywhere in the bucket.
 */
const ALLOWED = ["job-attachments"];
const DEFAULT_FOLDER = "job-attachments";

/** The folder to use, or null when the request names one that is not allowed. */
export function uploadFolder(requested: unknown): string | null {
  if (requested === undefined || requested === null || requested === "") return DEFAULT_FOLDER;
  return typeof requested === "string" && ALLOWED.includes(requested) ? requested : null;
}
