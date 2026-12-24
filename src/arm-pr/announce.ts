import { createHash } from "node:crypto";
import { crossRepoRedMarker } from "../pulls/cross-repo-red.ts";
import { reads, type Run } from "./code-host-reads.ts";

/**
 * The line that makes a once-only comment findable again; the blocker numbers are in it, so a CHANGED set is said afresh.
 * @param blockers the open blocker numbers of the row
 */
const blockedMarker = (blockers: number[]) => `<!-- arm-refused: open-blocker ${[...blockers].sort((a, b) => a - b).join(",")} -->`;

/**
 * The same for a deliberate refusal, keyed on the reason's own text, which names the heads and numbers it is about: a changed reason is said afresh.
 * @param why the reason the refusal gives
 */
export const deliberateMarker = (why: string) => `<!-- arm-refused: deliberate ${createHash("sha256").update(why).digest("hex").slice(0, 12)} -->`;

/**
 * #3544: THE REFUSAL, WHERE A HUMAN LOOKS -- one comment on the PR, not one per tick. The sweep re-asks every tick, so the comment
 * is found by its marker before it is posted; the wait is then read off the PR rather than guessed from a green, unarmed one.
 * A failed read or post is SAID and never turns the refusal into anything else: the PR was not armed either way.
 *
 * agent-org#992: ONE SHAPE FOR TWO REFUSALS. An open blocker is a wait that ends by itself, so its comment says nothing needs doing; a
 * red cross-repo leg (`files`) ends only when the author adds the declaration, so its comment says the line to add is in the reason, and
 * its marker holds the files so a changed set is said afresh.
 * `lead` (agent-org#1278) is the line above the refusal, the one that says whether a red leg's PR was disarmed.
 * A marker comment without this run's lead is a refusal made before the disarm, so it does not stand for this one.
 * @param args the PR's number and repo, the refusal, and the seams it is read and said through
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.verdict the refusal: its reason, and the blockers, files or deliberate flag it names
 * @param args.run the caller's `gh` runner, or absent when the code host runs it
 * @param args.error the seam a failure is said through
 * @param args.lead the line above the refusal, if any
 */
export function announceBlocked({ number, repo, verdict, run, error, lead }: {
        number: string | number; repo: string; verdict: { why: string; blockers: number[]; } | { why: string; files: string[]; } | { why: string; deliberate: true; }; run?: (ghArgs: string[]) => string; error: (line: string) => void; lead?: string;
    }): { posted: boolean; } {
  const marker = markerOf(verdict);
  const tail = tailOf(verdict);
  try {
    return postRefusalComment({ number, repo, run, marker, lead, why: verdict.why, tail });
  } catch (cause) {
    error(`arm-pr: could not tell #${number} why it is not armed: ${(cause as Error).message}`);
    return { posted: false };
  }
}

type RefusalVerdict = { why: string; blockers: number[]; } | { why: string; files: string[]; } | { why: string; deliberate: true; };

function markerOf(verdict: RefusalVerdict): string {
  if ("files" in verdict) return crossRepoRedMarker(verdict.files);
  if ("deliberate" in verdict) return deliberateMarker(verdict.why);
  return blockedMarker(verdict.blockers);
}

function tailOf(verdict: RefusalVerdict): string {
  if ("files" in verdict) return "This comment is posted once for this set of files, and again if the set changes.";
  if ("deliberate" in verdict) return "This comment is posted once for this reason, and again if the reason changes. Fix what it names (re-push the branch, or correct the `Closes` line) and the gate arms it on a later tick.";
  return "This comment is posted once; nothing needs doing here.";
}

function postRefusalComment({ number, repo, run, marker, lead, why, tail }: { number: string | number; repo: string; run?: Run; marker: string; lead?: string; why: string; tail: string; }): { posted: boolean; } {
  const existing = reads.readPullComments({ repo, number, run });
  const hasMarkerComment = existing.some(({ body }) => body.includes(marker) && (!lead || body.includes(lead)));
  if (hasMarkerComment) return { posted: false };
  reads.commentOnPull({ repo, number, body: `${marker}\n${lead ? `${lead}\n` : ""}**Not armed: ${why}.** ${tail}`, run });
  return { posted: true };
}
