/**
 * Tyre positions, as the company's tyre inspection sheet names them: the horse
 * (front pair + two diff axles), the trailer (three axles), and two spares.
 *
 * The frontend keeps the same list in lib/tyrePositions.ts — the backend never
 * offers positions, it only stores the label it is sent. This copy exists so the
 * rename below can be checked against the real list.
 *
 * Why the rename: the old list numbered axles straight through the rig, 1st to
 * 5th, so its "1st Axle" was the horse's first DIFF. On the sheet "1st Axle" is
 * the TRAILER's first axle. Same words, different wheel — a serial typed in off
 * the sheet would land on the wrong tyre.
 */
export const TYRE_POSITIONS = [
  // Horse
  "Left Front (1)",
  "1st Diff Left Out (2)",
  "1st Diff Left In (3)",
  "2nd Diff Left Out (4)",
  "2nd Diff Left In (5)",
  "Front Right (6)",
  "1st Diff Right Out (7)",
  "1st Diff Right In (8)",
  "2nd Diff Right Out (9)",
  "2nd Diff Right In (10)",
  // Trailer
  "1st Axle Left Out (11)",
  "1st Axle Left In (12)",
  "2nd Axle Left Out (13)",
  "2nd Axle Left In (14)",
  "3rd Axle Left Out (15)",
  "3rd Axle Left In (16)",
  "1st Axle Right Out (17)",
  "1st Axle Right In (18)",
  "2nd Axle Right Out (19)",
  "2nd Axle Right In (20)",
  "3rd Axle Right Out (21)",
  "3rd Axle Right In (22)",
  // Spares
  "1st Spare (23)",
  "2nd Spare (24)",
] as const;

/**
 * Old label → sheet label. The old axles 1–2 are the horse's diffs; old axles
 * 3–5 are the trailer's 1st–3rd axles. The old list had one spare.
 */
export const LEGACY_TYRE_POSITIONS: Record<string, string> = {
  "Front Left (1)": "Left Front (1)",
  "Front Right (2)": "Front Right (6)",
  "1st Axle Left Inner (3)": "1st Diff Left In (3)",
  "1st Axle Right Inner (4)": "1st Diff Right In (8)",
  "1st Axle Left Outer (5)": "1st Diff Left Out (2)",
  "1st Axle Right Outer (6)": "1st Diff Right Out (7)",
  "2nd Axle Left Inner (7)": "2nd Diff Left In (5)",
  "2nd Axle Right Inner (8)": "2nd Diff Right In (10)",
  "2nd Axle Left Outer (9)": "2nd Diff Left Out (4)",
  "2nd Axle Right Outer (10)": "2nd Diff Right Out (9)",
  "3rd Axle Left Inner (11)": "1st Axle Left In (12)",
  "3rd Axle Right Inner (12)": "1st Axle Right In (18)",
  "3rd Axle Left Outer (13)": "1st Axle Left Out (11)",
  "3rd Axle Right Outer (14)": "1st Axle Right Out (17)",
  "4th Axle Left Inner (15)": "2nd Axle Left In (14)",
  "4th Axle Right Inner (16)": "2nd Axle Right In (20)",
  "4th Axle Left Outer (17)": "2nd Axle Left Out (13)",
  "4th Axle Right Outer (18)": "2nd Axle Right Out (19)",
  "5th Axle Left Inner (19)": "3rd Axle Left In (16)",
  "5th Axle Right Inner (20)": "3rd Axle Right In (22)",
  "5th Axle Left Outer (21)": "3rd Axle Left Out (15)",
  "5th Axle Right Outer (22)": "3rd Axle Right Out (21)",
  "Spare Tyre (23)": "1st Spare (23)",
};

const byKey = new Map(
  Object.entries(LEGACY_TYRE_POSITIONS).map(([from, to]) => [from.trim().toLowerCase(), to])
);

/** The sheet label for an old one; anything else (already new, or unknown) is returned as-is. */
export function renameTyrePosition(position: string): string {
  return byKey.get(String(position || "").trim().toLowerCase()) ?? position;
}
