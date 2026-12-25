/**
 * Sections 2 and 3 of the queue table: each open PR with its counted `behind`, its arm state and its holds, and the PRs that are stalled or absorbed.
 */

/**
 * A held PR is unarmed by decision, so HELD outranks UNARMED. Held-and-armed keeps its own word, since the label says stop and auto-merge says go, the pair the hold exists to prevent.
 * @param prs the open PRs, or null when they could not be listed
 * @returns the section's lines, and whether it is incomplete
 */
export function renderOpenPRs(prs: any[] | null): { lines: string[]; incomplete: boolean; } {
  if (!prs) return { lines: ["   ? could not list open PRs"], incomplete: true };
  if (prs.length === 0) return { lines: ["   none open"], incomplete: false };
  const lines = prs.map((row) => openPrLine(row));
  return { lines, incomplete: prs.some((r) => r.behind === null || r.red === null || r.armed === null) };
}

type OpenPrRow = {
  number: number; owner: string; behind: number | null; red: string[] | null;
  armed: boolean | null; holders: string[]; queue?: { position?: number; } | null;
};

function openPrLine(row: OpenPrRow): string {
  const behind = row.behind === null ? "?" : String(row.behind);
  const red = row.red === null ? " red:?" : (row.red.length > 0 ? ` red: ${row.red.join(" ")}` : "");
  const arm = row.holders.length > 0
    ? (row.armed ? `HELD+ARMED(${row.holders.join(",")})` : `HELD(${row.holders.join(",")})`)
    : armedWord(row);
  return `   #${row.number}  ${row.owner.padEnd(11)} behind=${behind.padEnd(3)} ${arm}${red}`;
}

/**
 * The word for a pull request nobody has held. QUEUED is named rather than folded into `armed`, since auto-merge waiting for its checks and a queued pull request already merging are different facts. `armed?` is never `UNARMED`: when the queue was unreadable and REST shows no auto-merge, that is silence rather than an answer.
 * @param row the open PR's row
 * @param row.armed whether auto-merge is armed, or null when that could not be read
 * @param row.queue the PR's merge-queue reading, if any
 */
export function armedWord(row: { armed: boolean | null; queue?: { position?: number; } | null; }) {
  if (row.armed === null) return "armed? ";
  if (!row.armed) return "UNARMED";
  return row.queue ? `QUEUED(${row.queue.position ?? "?"})` : "armed  ";
}

/**
 * @param prs the open PRs
 * @returns the section's lines
 */
export function renderStalled(prs: any[]): string[] {
  const lines = [
    ...prs.filter((r) => r.absorbed).map((r) =>
      `   #${r.number}  ${r.owner}  behind=${r.behind}  ABSORBED (behind AND red -- the train will not `
      + `carry it, #600). red: ${r.red.join(" ")}`),
    ...prs.filter((r) => r.stalled && !r.absorbed).map((r) =>
      `   #${r.number}  ${r.owner}  behind=${r.behind}  idle ${r.idleMinutes}m`),
  ];
  return lines.length > 0 ? lines : ["   none"];
}
