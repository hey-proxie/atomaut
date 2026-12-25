#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: fleet-gated-nightly -- gather the open fleet-gated rows (no model), post the examined count as a fact on #914, then wake `orchestrator` to run the by-row batch #914's bar requires.
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { gh, REPO } from "../board/board-data.ts";
import { rows } from "../plugins/rows.ts";
import { allowanceRead, promptable, clearThenPrompt, PROMPT_REFUSED_PREFIX } from "../sessions/prompt-session.ts";
import { readAgents } from "../agents/herdr-agents.ts";
import { herdrRun } from "../agents/herdr-agents.ts";
import { FLEET_GATED_SELECTOR } from "../work-gate/causes/rows-fleet-batch.ts";
import { REVIEWER_STATE_DIR } from "../work-gate/vocabulary.ts";
import type { CannotAskFiring, FiringResult, FleetGatedListing, FleetGatedRow, NumberedRow, PerformFiringDependencies, WakeSeams } from "./fleet-gated-nightly.types.ts";

/** The row the examined count is posted to. It is kept as a string to match `gh`'s own argv shape. */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test names this row to pin the #914 comment, so the script exports it
export const STANDING_ROW = "914";
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test names this session to pin the wake, so the script exports it
export const SESSION = "orchestrator";

/** `0` the firing completed (whether it woke anyone or not); `2` the read could not be asked at all. */
const EXIT = { OK: 0, CANNOT_ASK: 2 };

const defaultHerdrRun = (arguments_: string[]) => herdrRun(arguments_);

/**
 * The most rows one read asks for, well above what this query should return. `gh issue list` defaults to 30, and a higher number only moves where a listing is cut short.
 */
const LIMIT = 500;

/**
 * Run by hand, after a fleet recovery or to re-post the #914 record. The scheduled path is `work-gate.ts`'s `fleet-batch-due` cause, since a cron is wrong for a question about state rather than a clock time.
 */
function main() {
  refuseUnknownFlags([], { entry: import.meta.url,
    command: "node packages/agent-org/src/readings/fleet-gated-nightly.ts" });

  const result = performFiring();
  if (result.kind === "cannot-ask") {
    reportCannotAsk(result.message);
    return;
  }

  reportFiring(result);
  process.exit(EXIT.OK);
}

function reportCannotAsk(message: string): void {
  process.stderr.write(`${message}\n`);
  process.exit(EXIT.CANNOT_ASK);
}

function reportFiring(result: Exclude<FiringResult, CannotAskFiring>): void {
  process.stdout.write(`${result.comment}\n`);
  if (result.kind === "quiet") {
    process.stdout.write("QUIET -- no fleet-gated row open right now; nobody woken.\n");
  } else if (result.kind === "not-woken") {
    process.stderr.write(`NOT WOKEN: ${result.why}\n`);
  } else {
    if (result.wakeReport) process.stderr.write(`${result.wakeReport}\n`);
    process.stdout.write(`WOKE ${SESSION}\n`);
  }
}

/**
 * THE WHOLE ORCHESTRATION, injectable, so a test can inject a stub for `herdrRun` (the code host's rows are the
 * test's own world) and assert what this firing actually DOES rather than only its pure text helpers --
 * the same seam `work-gate.ts`'s `performActions` uses. Before this, only `fleetGatedRows`,
 * `examinedComment` and `wakeText` were under test; `main`'s own two side effects -- the comment on #914
 * and the wake to `orchestrator` -- were not (reviewer-2 proved it on PR #1844 by swapping the real #914
 * comment for a print and showing the acceptance command still passed).
 *
 * Returns a tagged result rather than printing or exiting, so `main` is a thin projection onto stdout/stderr/exit code.
 * Its reads and writes go through the code host's rows, `herdrRun` and `allowance` (by default the state directory and the
 * seat's transcript), so every branch below is assertable without a real code host or `herdr` in the loop.
 *
 * The #914 comment is posted before the wake, so a wake that never lands still leaves a record of what was examined.
 *
 * @param deps what the firing reads and writes through, each part defaulting to the real one
 * @param deps.herdrRun sends the seat its order and reads the seat's state
 * @param deps.stateDir the directory the tick records usage pauses in
 * @param deps.allowance says why a seat is out of usage allowance, or `null` when it is not ({@link allowanceRead} by default)
 * @param deps.now the clock, as an ISO time, for the examined comment
 * @param deps.sleep the clear's settle ({@link clearThenPrompt}): real by default, injected by a test that is not about it (#2546)
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test runs a whole firing against injected seams, so the script exports it
export function performFiring({ herdrRun = defaultHerdrRun, stateDir: stateDirectory = REVIEWER_STATE_DIR,
  allowance = allowanceRead(herdrRun, stateDirectory), now = () => new Date().toISOString(), sleep }: PerformFiringDependencies = {}): FiringResult {
  const listed = listFleetGatedOrMessage();
  if ("message" in listed) return { kind: "cannot-ask", message: listed.message };
  return examineAndWake(listed.issues, now(), { herdrRun, allowance, sleep });
}

function listFleetGatedOrMessage(): FleetGatedListing {
  try {
    return { issues: fleetGatedRows() };
  } catch (error: any) {
    return { message: `CANNOT ASK: could not list fleet-gated rows `
      + `(${error?.message ?? error}). Nothing was examined and nothing was posted.` };
  }
}

function examineAndWake(issues: FleetGatedRow[], firedAtIso: string, seams: WakeSeams): FiringResult {
  const comment = examinedComment(issues, firedAtIso);
  const posted = postExaminedComment(comment);
  if (posted !== null) return { kind: "cannot-ask", message: posted };
  if (issues.length === 0) return { kind: "quiet", comment };
  return wakeSeat(comment, issues, seams);
}

function postExaminedComment(comment: string): string | null {
  try {
    rows().commentOnIssue({ repo: REPO, issue: STANDING_ROW, body: comment, run: gh });
    return null;
  } catch (error: any) {
    return `CANNOT ASK: could not post the examined-count comment on `
      + `#${STANDING_ROW} (${error?.message ?? error}).`;
  }
}

/**
 * The wake half of a firing: types the order naming `issues` into `orchestrator` through `herdrRun`, cleared first, unless the seat may not be
 * prompted or `allowance` refuses it; `sleep` is the clear's settle. `comment` is what #914 was already told, carried into the result.
 * A seat that cannot take the order is reported for a person to notice rather than failing the firing, since the #914 comment has already landed.
 * An order typed at a seat out of usage allowance is answered with the limit message and offered to nobody, so the allowance is checked first.
 * A prompt that never reached the seat is not a landed wake, so it is reported as not woken.
 */
function wakeSeat(comment: string, issues: NumberedRow[], { herdrRun, allowance, sleep }: WakeSeams): FiringResult {
  const why = promptable(SESSION, readAgents(herdrRun)) ?? allowance(SESSION);
  if (why) {
    return { kind: "not-woken", comment, why };
  }
  const wakeReport = clearThenPrompt(herdrRun, { label: SESSION, text: wakeText(issues) }, { sleep });
  if (wakeReport?.startsWith(PROMPT_REFUSED_PREFIX)) {
    return { kind: "not-woken", comment, why: wakeReport };
  }
  return { kind: "woke", comment, wakeReport };
}

/**
 * The fleet-gated rows open right now, on ANY milestone (#2443; #1830's query scoped by milestone, and the
 * selector both feeders share does not).
 * Throws on a refused read, and on a listing that saturated `LIMIT` and so MAY BE TRUNCATED; never
 * returns `[]` or a partial list for either. A refused read must never read as zero rows: `gh` exits non-zero with empty output on a refusal.
 * The listing is the code host's (`openRowsCarryingLabel`), run as the board's `gh` runs.
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test pins the listing's refusals, so the script exports it
export function fleetGatedRows(): FleetGatedRow[] {
  const issues = rows().openRowsCarryingLabel({ repo: REPO, label: FLEET_GATED_SELECTOR.label, limit: LIMIT, run: gh });
  if (issues.length >= LIMIT) {
    throw new Error(`fleetGatedRows: the listing returned ${issues.length} row(s) against a limit of `
      + `${LIMIT}, so it MAY BE TRUNCATED and this firing would examine only part of the fleet-gated `
      + "set. Raise the limit or page the query -- do not read a partial listing as the whole.");
  }
  return issues;
}

/**
 * PURE. What this firing states about itself, for #914 -- "examined N", never "all rows covered", per
 * this row's own Mutation: run against an empty set and it must say `examined 0`.
 * @param issues the fleet-gated rows the firing examined
 * @param firedAtIso when the firing ran, as an ISO time
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test pins the examined count's wording, so the script exports it
export function examinedComment(issues: NumberedRow[], firedAtIso: string) {
  const numbers = issues.map((i) => `#${i.number}`).join(", ");
  return `Nightly fleet-gated firing (#1830) at ${firedAtIso}: examined ${issues.length} row(s) `
    + "open with `fleet-gated`"
    + (issues.length > 0 ? ` -- ${numbers}. \`${SESSION}\` is to be woken to work through them by row, if it can take a prompt.`
      : ", none open right now. Nobody woken.");
}

/**
 * PURE. The order handed to `orchestrator` -- names the rows so the woken session does not have to
 * re-run the query itself, matching `work-gate.ts`'s own orders (the answer arrives with the wake, the
 * session does not wake to go and look).
 * This firing does not judge the captures: `orchestrator` still decides what each row's capture means, and the firing only replaces the remembering to ask.
 * @param issues the rows to name in the order
 */
// eslint-disable-next-line unicorn/no-exports-in-scripts -- the packaging test pins the order's wording, so the script exports it
export function wakeText(issues: NumberedRow[]) {
  const numbers = issues.map((i) => `#${i.number}`).join(", ");
  return `Nightly fleet-gated firing (#1830): ${issues.length} row(s) carry \`fleet-gated\` and are open `
    + `-- ${numbers}. Run tonight's by-row batch per #914's own bar: each row gets a `
    + "comment naming the capture, the reading, and whether it is now workable without the fleet -- or is "
    + "named not covered and why. State the examined count against this list when you report on #914.";
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
