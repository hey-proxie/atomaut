/**
 * The arming of green pull requests nothing armed (agent-org#488): the arming read of one tick, and the settle that arms a lone unarmed
 * pull request through the code-host port and records it, leaving a manager woken only when every candidate is unarmed.
 */
import { githubTicketAdapter, TRACKER } from "../../../ticket-port/github-adapter.ts";
import type { UnarmedFacts } from "../../pr-orders/pr-gate-readings.ts";
import { settleOutsideArm, settleOutsideRefusals } from "../../pr-orders/pr-gate-readings.ts";
import { armedAlready, EXIT as ARM_EXIT, runArmPr } from "../../../pulls/arm-pr-program.ts";
import { greenUnheldPrNumbers } from "../../causes/pr-checks.ts";
import { readEjections, readReenqueueState, requeueEjected } from "../../causes/pr-ejected.ts";
import { defaultRun, repositoryNow } from "../../reads/read-memo-and-exit.ts";
import { readArming } from "../../reads.ts";
import type { ArmingPort } from "../../vocabulary.ts";
import { REVIEWER_STATE_DIR } from "../../vocabulary.ts";
import { gateUnarmedOnAcceptance } from "./acceptance-gate-arming.ts";
import type { ArmCommandArguments, ArmEachArguments, ArmErrorArguments, ArmedCounts, ArmedReading, ArmingLog, ArmingOutcome, ArmingRun, ArmingSeams, ArmOneArguments, LogSeam, NotArmedArguments, RecordedSuffixArguments, SettleUnarmedOptions, WithheldPr } from "./unarmed-pr-arming.types.ts";
import type { ChangeRef } from "../../../ticket-port/port.types.ts";

/** agent-org#488: where the switch for `settleUnarmedPrs` is read; `off` restores the order as it was. */
export const GREEN_UNARMED_SWITCH_ENV = "A11IGN_PR_GREEN_UNARMED_BY_GATE";

/**
 * The arming port of the repository `scope` names. `armMerge` runs `arm-pr`'s own command (`runArmPr`, which is what the order has always told a manager to run:
 * the hold, authorship, ejection and blocker checks and the session label are all its) with the gate's `defaultRun`, so the identity and the call census are the
 * gate's. `runArmPr` reports an exit code, and an exit code is not "armed" (#1022), so a zero is READ BACK from the pull request's own state. Anything but a zero throws
 * with the command's own last line. `postDecision` is the ticket adapter's: a pull request is an item of the tracker whose comment endpoint is the issue's.
 */
const armingPortOf = (scope: string): ArmingPort => {
  const tickets = githubTicketAdapter({ run: defaultRun, scope });
  return {
    postDecision: (ref, decision) => tickets.postDecision(ref, decision),
    armMerge: wasPullRequestArmed,
  };
};

function wasPullRequestArmed(ref: ChangeRef): boolean {
  const [repository, number] = ref.id.split("#", 2);
  const said: string[] = [];
  const code = runArmPr({
    argv: [`--pr=${number}`, `--repo=${repository}`], env: {}, run: defaultRun, sleep: () => "ok",
    log: (line) => { said.push(line); }, error: (line) => { said.push(line); },
  });
  if (code !== ARM_EXIT.DONE) throw new Error(`arm-pr exited ${code}: ${said.findLast((line) => line.trim() !== "") ?? "it said nothing"}`);
  return armedAlready({ number, repo: repository, run: defaultRun, error: () => {} }) !== null;
}

/**
 * agent-org#488: THE ARMING READ OF ONE TICK, ITS EJECTIONS AND WHAT THE GATE DID ABOUT THE UNARMED ONES -- `readEjections(readUnarmed(...))` as it was, with
 * `settleUnarmedPrs` between that and the order. `null` is a refused read, as before. The revert is the `unarmed:` line below.
 * The outside arming runs first and what it arms leaves the unarmed list, and it is off unless `outside.arm` is set in the project's decisions.json. The outside refusals run as a shadow that records beside the job and acts on nothing. An ejection that was not the pull request's own is armed here, so no owner is woken for it.
 * @param openPrs the scope's open pull requests
 * @param required the checks that can block a merge, or `null` for "could not be read"
 * @param seams the scope, the runner, the ports and the clock the read is made with
 * @param seams.scope the repository the pull requests belong to, `repositoryNow()` by default
 * @param seams.run the runner the reads go through, `gh` by default
 * @param seams.portFor the arming port of one repository, by `owner/name`
 * @param seams.env the tick's environment, which holds the arming switches
 * @param seams.log where a line about arming is said, stderr by default
 * @param seams.state the re-enqueue state the ejections are read against
 * @param seams.now the clock the requeue is made at
 * @param seams.refusals the seams of the shadow pass, for a test that runs the tick's own chain; the tick passes none
 */
export function readArmingOf(openPrs: any[], required: string[] | null, { scope = repositoryNow(), run = defaultRun, portFor = armingPortOf, env: environment = process.env, log, state, now = Date.now(), refusals = {} }: ArmingSeams = {}) {
  const say = log ?? ((line: string) => process.stderr.write(line));
  settleOutsideArm(openPrs, { scope, run, log: say });
  settleOutsideRefusals(openPrs, { scope, run, log: say, stateDir: REVIEWER_STATE_DIR, ...refusals });
  const armed = armedReadingOf(openPrs, required, run);
  if (armed === null) return null;
  const requeued = requeueEjected(armed.split.ejections, { prs: openPrs, scope, run, portFor, state: state ?? readReenqueueState(), now, log: say, evidence: armed.split.evidence });
  const gated = gateUnarmedOnAcceptance(armed.split.unarmed, { openPrs, scope, env: environment, ...logSeam(log) });
  const settled = settleUnarmedPrs(gated.armable, { armed: armed.reading.armed.length, of: armed.candidates.length, portFor, scope, env: environment, ...logSeam(log) });
  const unarmed = gated.withheld.length === 0 ? settled : withWithheld(settled, gated.withheld, { armed: armed.reading.armed.length, of: armed.candidates.length });
  return { unarmed, ejections: requeued.remaining, stranded: requeued.stranded, networkNotRequeued: requeued.networkNotRequeued };
}

/**
 * The candidates, the arming read and the ejection split of one tick, or `null` when either read was
 * refused. The candidates are what `greenUnheldPrNumbers` says could merge, the read is `readArming`'s answer
 * for them, and the split is `readEjections`'s answer for the unarmed ones.
 *
 * @param openPrs the scope's open pull requests
 * @param required the checks that can block a merge, or null for "could not be read"
 * @param run the gate's runner
 * @returns the three readings, or `null` for a refused read
 */
function armedReadingOf(openPrs: any[], required: string[] | null, run: ArmingRun): ArmedReading | null {
  const candidates = greenUnheldPrNumbers(openPrs, required);
  const reading = readArming(candidates, run);
  const split = readEjections(reading === null ? null : reading.unarmed, run);
  if (reading === null || split === null) return null;
  return { candidates, reading, split };
}

/**
 * The log seam the arming settles take: present only when a caller said where to log, so the settle's own
 * `log === undefined` reading does not fire and stderr stays the default.
 *
 * @param log where a line about arming is said, when a caller named one
 * @returns the seam to spread into the settle's options
 */
function logSeam(log: ArmingLog | undefined): LogSeam {
  return log === undefined ? {} : { log };
}

/**
 * agent-org#1502: the unarmed list `settleUnarmedPrs` returned, with the ones acceptance withheld added back as `withheld` so the order names them.
 * @param settled the unarmed list `settleUnarmedPrs` returned, or its facts
 * @param withheld the pull requests acceptance withheld, with why
 * @param counts how many candidates were armed, and how many there were
 * @param counts.armed how many candidates the read says ARE armed now
 * @param counts.of how many candidates there were
 */
function withWithheld(settled: number[] | UnarmedFacts, withheld: WithheldPr[], counts: ArmedCounts): UnarmedFacts {
  const facts: UnarmedFacts = Array.isArray(settled) ? { numbers: settled, ...counts } : settled;
  const numbers = [...facts.numbers, ...withheld.map((w) => w.number)].toSorted((a, b) => a - b);
  return { ...facts, numbers, withheld };
}

/**
 * agent-org#488 (Phase 1 of a11ign/a11ign#4505): A LONE UNARMED PULL REQUEST IS ARMED BY THE GATE, AND A MANAGER IS WOKEN ONLY WHEN EVERY CANDIDATE IS UNARMED.
 *
 * The cause's own declaration says the act is one command and the judgment is the fork between "this pull request missed its arming event" and "the arming
 * credential is refusing, so nothing in the repository can arm anything" (#1969). The fork is a count the gate already holds, and this reads it:
 *
 *  - ONE candidate unarmed, or several unarmed beside at least one that IS armed: the credential works, so the gate arms each unarmed one through the code-host
 *    port (`arm-pr`'s own command, with its hold, authorship, ejection and blocker checks) and records it with one `postDecision` on the pull request. No order.
 *  - SEVERAL candidates unarmed and none armed: the signature of the outage. The gate arms NOTHING and the order goes to the manager with the count in it,
 *    because getting that fork wrong is the failure this cause exists to end.
 *
 * EVERY DOUBT IS A WAKE, as #490 did it. A pull request the gate did not arm (the command refused, held it, found an open blocker, or the read-back says it is not
 * armed) stays in the order, with what the gate saw. The count is of POSITIVELY armed candidates: one the read did not cover is not evidence the credential works.
 *
 * THE SWITCH: `A11IGN_PR_GREEN_UNARMED_BY_GATE=off` in the tick's environment returns the list as it is, with no write and no port asked, and the order is today's.
 * The one-line revert in code is the call site in `readArmingOf`: `unarmed: settleUnarmedPrs(...)` back to `unarmed: split.unarmed`. Live cutover, no shadow phase.
 *
 * @param unarmed the candidates still unarmed once the ejected ones were split out (`readEjections`)
 * @param opts the arming readings and the ports it settles with
 * @param opts.armed how many candidates the read says ARE armed now
 * @param opts.of how many candidates there were
 * @param opts.portFor the arming port of one repository, by `owner/name`: the only way this function reaches the code host or a tracker
 * @param opts.env the tick's environment, which holds the `A11IGN_PR_GREEN_UNARMED_BY_GATE` switch
 * @param opts.log where a line about arming is said, stderr by default
 * @param opts.now the clock the record's `runId` is made from, injected so a test moves time
 * @param opts.scope the repository the pull requests belong to, `repositoryNow()` by default
 * @returns the facts the order is made from: `unarmed` itself when the switch is off or nothing is unarmed, else the ones the gate did not arm
 */
export function settleUnarmedPrs(unarmed: number[], { armed, of, portFor, env: environment = process.env, log = (line) => process.stderr.write(line), now = Date.now(), scope = repositoryNow() }: SettleUnarmedOptions): number[] | UnarmedFacts {
  if (environment[GREEN_UNARMED_SWITCH_ENV] === "off" || unarmed.length === 0) return unarmed;
  if (armed === 0 && unarmed.length > 1) return { numbers: unarmed, of, armed };
  const { left, tried } = armEachOf({ unarmed, scope, portFor, now, log });
  return left.length === 0 ? [] : { numbers: left, of, armed, tried };
}

function armEachOf({ unarmed, scope, portFor, now, log }: ArmEachArguments): ArmingOutcome {
  const tried: WithheldPr[] = [];
  for (const number of unarmed) {
    const why = armOne({ number, scope, portFor, now, log });
    if (why !== null) tried.push({ number, why });
  }
  return { left: tried.map((one) => one.number), tried };
}

/**
 * Arms one pull request through the port and records it; `null` when it is armed, else why it is not (said once, short).
 * The arm runs before the record, so a comment never says a pull request is armed when it is not.
 * @param seams the pull request and the port, clock and log it is armed with
 * @param seams.number the pull request's number
 * @param seams.scope the repository the pull request belongs to
 * @param seams.portFor the arming port of one repository, by `owner/name`
 * @param seams.now the clock the record's `runId` is made from
 * @param seams.log where a line about the arming is said
 */
function armOne({ number, scope, portFor, now, log }: ArmOneArguments): string | null {
  const port = portFor(scope);
  const why = armCommandOf({ number, scope, port, log });
  if (why !== null) return why;
  const recorded = recordedSuffixOf({ number, scope, port, now });
  log(`pr-green-unarmed: armed #${number}${recorded} -- no order.\n`);
  return null;
}

function armCommandOf({ number, scope, port, log }: ArmCommandArguments): string | null {
  try {
    return port.armMerge({ host: TRACKER, id: `${scope}#${number}` }) ? null : notArmedSaid({ number, log });
  } catch (error) {
    return armErrorSaid({ number, error, log });
  }
}

function notArmedSaid({ number, log }: NotArmedArguments): string {
  log(`pr-green-unarmed: ran the arming command on #${number} and it is NOT armed -- it stays in the order.\n`);
  return "the arming command ran and the pull request is still not armed (held, blocked on an open row, or refused: its own lines say which)";
}

function armErrorSaid({ number, error, log }: ArmErrorArguments): string {
  const why = String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 200);
  log(`pr-green-unarmed: COULD NOT ARM #${number} (${why}) -- it stays in the order.\n`);
  return why;
}

function recordedSuffixOf({ number, scope, port, now }: RecordedSuffixArguments): string {
  try {
    port.postDecision({ tracker: TRACKER, scope, id: number }, { role: "work-gate", runId: `tick-${now}`, kind: "pr-green-unarmed", text:
      "**work-gate, pr-green-unarmed:** this pull request was green on every required check, not held and not armed, while another candidate in the queue was armed or it was the only "
      + "one unarmed, so the arming credential is working. The gate ran `arm-pr` on it and it is armed (agent-org#488). No manager was woken." });
    return "";
  } catch (error) {
    return `, COULD NOT RECORD IT ON THE PULL REQUEST (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 120)})`;
  }
}
