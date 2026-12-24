import { newestVerdictRun } from "../trunk/trunk-red.ts";

/**
 * #2391: THE FIX FOR A RED `main` JUMPS THE MERGE QUEUE -- the three decisions the row handed to its builder,
 * written as DATA so a test can pin them (`RED_TRUNK_POLICY`'s shape, for `RED_TRUNK_POLICY`'s reason).
 *
 * THE MARKER is a body line, `Fixes-trunk: <sha>`, where the sha is a merge `trunk.yml` read red -- the one the
 * `trunk-red` order names. A body line and not a label: a label is applied by anybody with triage and read by
 * nothing here, while the body is what `Closes` already rides, so it is parsed the way `Closes` is.
 *
 * A JUMP IS A PRIVILEGE, SO IT IS REFUSED WHILE `main` IS NOT RED -- and "not red" includes "could not be read".
 * Anybody can type the marker, so the marker alone grants nothing: the grant is `main`'s own newest verdict.
 * A REFUSED JUMP STILL ARMS, the ordinary way. The privilege is withheld; the PR is not stranded by a stale or
 * mistyped line, which would turn a speed feature into a way to hold a merge.
 *
 * A SECOND RED WHILE A FIX IS QUEUED changes nothing about the queued one -- nothing here ever removes a PR from
 * the queue -- and the marker is honoured when it names ANY merge in the CURRENT red streak, not only the newest.
 * That is the ordinary case, not the odd one: other PRs keep merging onto a red `main` (`RED_TRUNK_POLICY`), each
 * one another red `trunk.yml` run, so a marker that had to name the newest red would need editing after every
 * merge in the window it exists for. A streak that ended in green ends the privilege with it.
 */
export const TRUNK_FIX_POLICY = Object.freeze({
  marker: "Fixes-trunk:",
  grantedOnlyWhileMainIsRed: true,
  unreadableRedIsNotRed: true,
  refusedJumpStillArms: true,
  honouredForAnyMergeInTheRedStreak: true,
  neverDisplacesAQueuedPr: true,
});

/**
 * The streak is read PAGE BY PAGE until a green verdict ends it, because the policy says ANY merge in the current
 * streak is eligible and a fixed window silently made that false past its size (#2441's review: a window of 1 kept
 * every test green). The cap is the honest limit -- a streak still unbroken after this many runs is reported as
 * unreadable to its end, never as "the marker names nothing".
 */
export const RED_STREAK_PAGE_SIZE = 100;
export const RED_STREAK_MAX_PAGES = 10;

/** How much of a sha a message quotes -- enough to grep, short enough to read. */
const SHA_ABBREV = 9;

/** A body LINE, anchored, so a paragraph that merely discusses the marker (this row's own PR does) grants nothing. */
const TRUNK_FIX_LINE = /^[ \t]*Fixes-trunk:[ \t]*(.*?)[ \t]*$/gim;
const MERGE_SHA = /^[0-9a-f]{7,40}$/i;

/**
 * Does the streak already name one of the marker's shas? Then it is IN the streak, however much more of it there is.
 * @param streak the red runs, newest first
 * @param shas the shas the marker names
 */
export const streakNames = (streak: ReturnType<typeof redStreak>, shas: string[]) => streak.some((run) => shas.some((sha) => run.head_sha.toLowerCase().startsWith(sha)));

/**
 * PURE. The run of consecutive RED `trunk.yml` verdicts on `main`, newest first -- empty when `main` is green.
 * Built by asking `newestVerdictRun` again with the run it just answered removed, so "what counts as a verdict"
 * (completed, success or failure, a cancelled run looked through) is the gate's own predicate and not a copy.
 * A second reading of red here would let the two disagree about whether the fix is owed.
 * @param payload the `actions/workflows/<f>/runs` body
 */
export function redStreak(payload: Parameters<typeof newestVerdictRun>[0]): { id: number; head_sha: string; conclusion: string; html_url: string; }[] {
  return redStreakReading(payload).streak;
}

/**
 * What became of a GRANTED jump: `front` (read back at position 1), `behind` / `unconfirmed` (queued or possibly queued, NOT confirmed at the front -- exit `JUMP_UNCONFIRMED`), or `not-jumped` (nothing was enqueued, so the ordinary arm still has to run).
 */
export type JumpResult = { kind: "front" | "behind" | "unconfirmed" | "not-jumped", why: string };

/**
 * PURE. `redStreak`, plus whether the streak is KNOWN to have ended: `ended` is true only when a GREEN verdict was
 * seen after the reds. A streak that runs out of runs is not known to be over -- the next page may hold more of it,
 * which is exactly the difference between "the marker names nothing" and "this page does not say".
 * @param payload the body of the `actions/workflows/<f>/runs` answer
 */
export function redStreakReading(payload: Parameters<typeof newestVerdictRun>[0]): { streak: ReturnType<typeof redStreak>; ended: boolean; } {
  return streakOfRuns(payload?.workflow_runs ?? []);
}

function streakOfRuns(remaining: NonNullable<NonNullable<Parameters<typeof newestVerdictRun>[0]>["workflow_runs"]>): { streak: ReturnType<typeof redStreak>; ended: boolean; } {
  const run = newestVerdictRun({ workflow_runs: remaining });
  if (run === null) return { streak: [], ended: false };
  if (run.conclusion !== "failure") return { streak: [], ended: true };
  const rest = streakOfRuns(remaining.filter((r) => r.id !== run.id));
  return { streak: [run, ...rest.streak], ended: rest.ended };
}

/**
 * PURE. May this PR jump? `streak` is `redStreak`'s answer, or `null` when it could not be read.
 * `marked: false` means the body said nothing, and the caller stays silent about a privilege nobody asked for.
 * @param declaration the parsed `Fixes-trunk:` declaration of the PR body
 * @param streak `redStreak`'s answer, or null when it could not be read
 */
export function jumpDecision(declaration: ReturnType<typeof extractTrunkFixDeclaration>, streak: ReturnType<typeof redStreak> | null): { marked: boolean; grant: boolean; reason: string; } {
  if (declaration.kind === "none") return { marked: false, grant: false, reason: "" };
  if (declaration.kind === "malformed") return { marked: true, grant: false, reason: declaration.detail };
  if (streak === null) {
    return { marked: true, grant: false, reason: "could not read whether main is red -- an unreadable trunk is not a red one" };
  }
  if (streak.length === 0) return { marked: true, grant: false, reason: "main is NOT red, and a jump is granted only for a red one" };
  return namedInStreak(declaration.shas, streak);
}

function namedInStreak(shas: string[], streak: ReturnType<typeof redStreak>): { marked: boolean; grant: boolean; reason: string; } {
  const named = streak.find((run) => shas.some((sha) => run.head_sha.toLowerCase().startsWith(sha)));
  return named
    ? { marked: true, grant: true, reason: `main is red and \`${named.head_sha.slice(0, SHA_ABBREV)}\` is in its current red streak (${named.html_url})` }
    : { marked: true, grant: false,
      reason: `main is red but none of ${shas.join(", ")} is in its current red streak (${streak.map((r) => r.head_sha.slice(0, SHA_ABBREV)).join(", ")})` };
}

/**
 * PURE. What does the PR body say about a red trunk -- `none`, `fixes-trunk` with the shas it names, or
 * `malformed`? The three shapes are kept apart for `extractClosesDeclaration`'s reason: a check that cannot tell
 * "wrote something wrong" from "wrote nothing" cannot tell an author who tried from one who never noticed.
 * @param body the PR's body, or null or undefined
 */
export function extractTrunkFixDeclaration(body: string | null | undefined): { kind: "none"; } | { kind: "fixes-trunk"; shas: string[]; } | { kind: "malformed"; detail: string; } {
  const values = [...String(body ?? "").matchAll(TRUNK_FIX_LINE)].map((m) => m[1]);
  if (values.length === 0) return { kind: "none" };
  const bad = values.find((v) => !MERGE_SHA.test(v));
  if (bad !== undefined) {
    return { kind: "malformed", detail: `\`${TRUNK_FIX_POLICY.marker}\` must name a merge sha of 7 to 40 hex characters, got \`${bad}\`` };
  }
  return { kind: "fixes-trunk", shas: [...new Set(values.map((v) => v.toLowerCase()))] };
}
