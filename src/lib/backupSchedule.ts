const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Whether the weekly backup should run now, outside its Monday slot. True only
 * when the last successful run is more than a week old (or there never was one)
 * — i.e. the slot was missed while the server was down. A restart late on Sunday
 * is left to the cron rather than running a day early.
 */
export function isBackupDue(lastSuccessAt: Date | null, now: Date): boolean {
  if (!lastSuccessAt) return true;
  return now.getTime() - lastSuccessAt.getTime() > WEEK_MS;
}

/**
 * Whether two connection strings point at the same cluster. Credentials and
 * path are ignored: the backup is written under the production database's own
 * name, so the same host means writing into production itself. A string that
 * cannot be read counts as the same — refusing is the safe answer.
 */
/**
 * The database a connection string names — Mongo's own default, `test`, when it
 * names none. Empty when the string cannot be read.
 */
export function databaseOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, "")) || "test";
  } catch {
    return "";
  }
}

export function sameCluster(a: string, b: string): boolean {
  try {
    // Hostnames of non-http schemes are not lowercased by URL, so do it here.
    return new URL(a).host.toLowerCase() === new URL(b).host.toLowerCase();
  } catch {
    return true;
  }
}
