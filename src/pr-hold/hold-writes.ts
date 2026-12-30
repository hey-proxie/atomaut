/**
 * The writes of a hold on the pull request, each read back: the labels, and the comment that says why.
 */

import { rows } from "../plugins/rows.ts";
import { HOLD_PREFIX, holdersOf } from "../pulls/pr-state/pr-hold-state.ts";
import { WAIT_MARKER } from "../wait-condition/declared-waits.ts";
import { EXIT } from "./command-line.ts";
import type { PartialTake, TakeAfterDisplacing } from "./hold-writes.types.ts";
import { hostRun, mention, prLabels } from "./host-reads.ts";
import type { HeldPr } from "./host-reads.types.ts";

/**
 * #1481: THE DISPLACING WRITES, THEN THE TAKE -- and once a displacement has LANDED, a failure is REPORTED,
 * naming every label that came off, never thrown. Thrown, it escaped `main` and Node exited 1, which this
 * file's header defines as REFUSED, "nothing done", while another session's hold was already gone.
 *
 * A failure before any label came off is rethrown unchanged: nothing is known to have landed, so it stays
 * the exit it always was. The displace-first ORDER stays too -- see `takeHold`'s own header for why.
 *
 * @param pr the held pull request
 * @param session the session taking the hold
 * @param displaces the sessions whose holds are removed first
 * @returns the operator-facing message for a partial write, or `null` when every write succeeded
 */
export function displaceThenTake(pr: HeldPr, session: string, displaces: string[]): string | null {
  const removed: string[] = [];
  try {
    takeAfterDisplacing({ pr, session, displaces, removed });
    return null;
  } catch (error) {
    if (removed.length === 0) throw error;
    return partialTakeText({ pr, session, removed, error });
  }
}

function takeAfterDisplacing({ pr, session, displaces, removed }: TakeAfterDisplacing): void {
  for (const displaced of displaces) {
    writeLabel(pr, displaced, "remove");
    removed.push(`${HOLD_PREFIX}${displaced}`);
  }
  writeLabel(pr, session, "add");
}

/**
 * #3862: A SESSION'S FIRST HOLD ADDS A LABEL THE REPOSITORY DOES NOT HAVE YET. `gh pr edit --add-label` refuses
 * one (`'hold:worker-x' not found`), so the take died with a Node stack and every new session created its label by
 * hand. Create it, with the description the hand-made ones carry, and add it ONCE MORE; any other failure, and a
 * failed create, is rethrown as it always was. The one retry is deliberate: a second `not found` is a fault, not a
 * label still to be made.
 *
 * @param pr the held pull request
 * @param session the session whose hold label is written
 * @param how `add` puts the label on, `remove` takes it off
 */
export function writeLabel(pr: HeldPr, session: string, how: "add" | "remove") {
  rows().editHeldPullLabel({ repo: pr.repo, number: pr.number, label: `${HOLD_PREFIX}${session}`, how, createdWith: `This PR is HELD by ${session} and must not merge.`, run: hostRun() });
}

function partialTakeText({ pr, session, removed, error }: PartialTake): string {
  return `${mention(pr)}: DISPLACED BUT NOT HELD (exit ${EXIT.DISPLACED_NOT_HELD}) -- removed ${removed.join(", ")}; `
    + `the next label write failed, so ${HOLD_PREFIX}${session} was NOT added: `
    + `${(error as Error).message.trim()}\n`
    + `  Read ${mention(pr)}'s labels before acting, then take it again (\`pnpm run pr:hold ${pr.number} `
    + `${pr.key === "" ? "" : `--repo-key=${pr.key} `}--session=${session} --steal\`) or tell the displaced session its hold is gone.\n`;
}

/**
 * DID THE HOLD LABEL ACTUALLY LAND? `null` when it did, an operator-facing message when it did not.
 *
 * READ BACK, because taking a hold is two or more writes and either can half-succeed. `gh pr edit`
 * exiting 0 says the request was accepted, not that the PR now says what you think -- the same reason
 * `/health.code` is checked over HTTP rather than through the channel that performed the deploy.
 *
 * Extracted from `takeHold` when the re-arm marker gained the same read-back and pushed that function
 * over its complexity budget: two writes verified the same way is one step written twice, and the
 * extraction is what makes them look alike rather than a coincidence.
 *
 * @param pr the held pull request
 * @param session the session that should hold it
 */
export function holdLanded(pr: HeldPr, session: string): string | null {
  const after = prLabels(pr.number, pr.repo);
  const nowHeld = after === null ? null : holdersOf(after).map((label) => label.slice(HOLD_PREFIX.length));
  if (nowHeld !== null && nowHeld.length === 1 && nowHeld[0] === session) return null;
  return `${mention(pr)}: THE WRITE DID NOT LAND AS INTENDED. Expected exactly `
    + `${HOLD_PREFIX}${session}; the PR now reads `
    + `${nowHeld === null ? "unreadable" : nowHeld.join(", ") || "no holder"}.\n`
    + "  Fix it by hand with `gh pr edit --add-label/--remove-label` before anyone acts on this PR.\n";
}

/**
 * RECORD WHY THE PR IS HELD, as a comment, because a label holds no text. THE MARKER IS WRITTEN FOR EVERY TAKE, with or without \`--until\`: the
 * newest marker is the hold's reason, so a hold taken with none must supersede an older hold's condition rather than inherit it. Read back, like
 * every write here.
 * @param pr the held pull request
 * @param session the session taking the hold
 * @param until what the hold waits for, or `null` when no condition was named
 * @returns whether the marker is on the PR
 */
export function isUntilMarkerPosted(pr: HeldPr, session: string, until: string | null): boolean {
  const body = [WAIT_MARKER, `Held by \`${session}\`.`,
    until === null ? "No condition was named, so nothing says when this hold ends." : `Waiting-for: ${until}`].join("\n");
  try {
    return isPostedAndReadBack(pr, body);
  } catch {
    return false;
  }
}

function isPostedAndReadBack(pr: HeldPr, body: string): boolean {
  const run = hostRun();
  rows().commentOnPull({ repo: pr.repo, number: pr.number, body, run });
  return rows().readPullComments({ repo: pr.repo, number: pr.number, run }).some((comment) => comment.body.trim() === body);
}
