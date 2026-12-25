/**
 * The act that takes the claim labels off closed rows whose holder is no longer listed, and says on stderr what it kept, read or could not read.
 */
import { closedClaimDebris, closedClaimLabelsWhenListed } from "./causes/rows-claims-closed.ts";
import { defaultRun, repositoryNow } from "./reads/read-memo-and-exit.ts";
import { stripClaimLabelsVia } from "../claims/claim-label-strip.ts";
import type { ClosedClaimStripSeams } from "./closed-claim-labels.types.ts";

/**
 * #3883: THE ACT, and the only place the gate takes a label off a CLOSED row. The close path strips only a close it drives itself (`close-rows-for-merged-pr.ts`, and its sweep over
 * MERGED pull requests), so a row closed by hand, as not planned, or by a `Closes` GitHub resolved with another actor kept `in-progress` for ever and the pile refilled (#3866 stripped
 * 244 of 270 once). The decision a hand close cannot make -- is the holder listed -- is made here, where herdr's listing is already in hand, and the strip is the close path's own
 * (`stripClaimLabelsVia`), so the two cannot disagree on which labels go.
 *
 * SAID ON STDERR, NEVER STDOUT: stdout is the orders, one JSON line each. A row KEPT because its holder is listed is NAMED (it stays until that seat releases it), and an unread
 * read or an unasked one is said as such and never as "no debris". A refused edit is said and the tick goes on: the next tick asks again.
 *
 *
 * @param asked the closed rows read with herdr's listing, or `null` when the listing was missing
 * @param given the injected `gh`, output, repository and clock
 * @param given.gh runs the label edit
 * @param given.say writes each line, to stderr by default
 * @param given.repo the repository the rows are in
 * @param given.nowMs the clock reading in milliseconds
 * @returns how many rows had their labels taken off
 */
export function stripClosedClaims(asked: ReturnType<typeof closedClaimLabelsWhenListed>, { gh = defaultRun, say = (line) => process.stderr.write(`${line}\n`), repo: repository = repositoryNow(), nowMs = Date.now() }: ClosedClaimStripSeams = {}): number {
  if (asked === null) { say("GATE: closed rows' claim labels were NOT read this tick: herdr's listing was missing or incomplete, so no holder can be called unlisted."); return 0; }
  for (const unread of asked.unread) say(`GATE: the closed rows of ${unread} still carrying a claim label were NOT read this tick (the read was refused) -- none of its was stripped.`);
  if (asked.rows === null) return 0;
  const { strip, kept } = closedClaimDebris(asked.rows, asked.agents, nowMs);
  for (const { number, holders, repo: at } of kept) say(`GATE: closed ${at === undefined ? "" : `${at}`}#${number} keeps its claim labels: ${holders.join(", ")} is listed by herdr, and releases it.`);
  const results = strip.map(({ number, labels, repo: at = repository }) => stripClaimLabelsVia(number, labels, { repo: at, gh, say, logPrefix: "GATE" }));
  return results.filter((result) => result === "stripped").length;
}
