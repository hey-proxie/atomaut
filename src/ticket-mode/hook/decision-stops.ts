/**
 * The stops that wait on a decision file: a stand-off's planner or worker round, the round cap's planner, and a wait cycle's planner, each judged on what it wrote.
 */
import { join } from "node:path";
import { bodyHash } from "../round-limits/standoff-body-hash.ts";
import { parseStandoffDecision } from "../round-limits/standoff-decision.ts";
import { STANDOFF_DECISION_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../round-limits/standoff-files.ts";
import { CAP_DECISION_FILE, CAP_PLANNER_FILE } from "../round-limits/cap-files.ts";
import { parseCapDecision } from "../round-limits/cap-decision.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "../round-limits/cycle-files.ts";
import { parseCycleDecision, parseCycleMark, relationsWords } from "../round-limits/cycle-decision.ts";
import { checkOutcome } from "../ticket-source/outcome.ts";
import { escalationList } from "../decisions/escalation.ts";
import { PLAN_DIR } from "../worker-files/worker-files.ts";
import { firstLine } from "./refusal.ts";
import type { Judgment, OutcomeRead, StopIo } from "./stop-types.ts";

type RoundPull = { head?: unknown; body?: unknown };

/**
 * A STAND-OFF ROUND'S `reviewed` (A11-290). The planner's round (`standoff-planner-run`) must have written its decision (`standoff-decision.json`: amended or upheld, with a reason) and, for an amended one, the amended plan in its plan folder. The worker's round
 * (`standoff-round.json`, the head and a hash of the description each pull request had when the round began) must have changed something: a `reviewed` that leaves every pull request at the same head with the same description is a second reply with no change, and is
 * refused unless the worker stops on an item of the escalation list. Both are counted and bounded like every refusal. A pull request `gh` cannot read allows the stop out loud, as the other checks do. Null for a run that is neither, and for an outcome that is not `reviewed`.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the check reads
 */
export function standoffStop(ticketDir: string, { text }: OutcomeRead, io: StopIo): Judgment | null {
  const checked = checkOutcome(text);
  if ("problem" in checked || checked.outcome.kind !== "reviewed") return null;
  if (io.exists(join(ticketDir, CAP_PLANNER_FILE))) return capDecisionStop(ticketDir, io);
  if (io.exists(join(ticketDir, STANDOFF_PLANNER_FILE))) return plannerDecisionStop(ticketDir, io);
  const round = join(ticketDir, STANDOFF_ROUND_FILE);
  return io.exists(round) ? unchangedStop(round, io) : null;
}

/**
 * The refusal of the deciding agent's `reviewed` for a stand-off that has no usable decision, or null when it has one: the board's own rule for the file (`standoff-decision.ts`) judges it.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function plannerDecisionStop(ticketDir: string, io: StopIo): Judgment | null {
  const file = join(ticketDir, STANDOFF_DECISION_FILE);
  const planDir = join(ticketDir, PLAN_DIR);
  const judge = (text: string): string | null => {
    const read = parseStandoffDecision(text, file, { dir: planDir, files: io.planNames(planDir).length });
    return typeof read === "string" ? read : null;
  };
  return decisionFileStop(file, io, { missing: "this is the deciding agent's round for a stand-off", hint: '`{ "decision": "amended" | "upheld" | "overridden", "reason": "<one or two sentences, quoting the evidence you read>" }`', judge });
}

/**
 * The refusal of a planner's `reviewed` (or, for a wait-cycle round, `planned`: `ends`) that has no usable decision file, or null when it has one: `missing` says why the file is wanted, `hint` how to write it, and `judge` answers the words that refuse the file's text, or null when it will do.
 * @param file the decision file's path
 * @param io the filesystem the check reads
 * @param options what the refusal says, and how the file is judged
 * @param options.missing why the file is wanted
 * @param options.hint how to write the file
 * @param options.judge the words that refuse the file's text, or null when it will do
 * @param options.ends the outcome the planner writes again after the file, `reviewed` by default
 */
function decisionFileStop(file: string, io: StopIo, { missing, hint, judge, ends = "reviewed" }: Readonly<{ missing: string; hint: string; judge: (text: string) => string | null; ends?: "reviewed" | "planned" }>): Judgment | null {
  const stuck = `without a usable ${file}, so this one is allowed and the board hands the run to a person`;
  const ask = (why: string): Judgment => ({ ask: `${why}. Write ${file} as ${hint} before you write ${ends} again.`, stuck });
  return io.exists(file) ? judgedDecision({ file, io, judge, ask }) : ask(`${missing}, and ${file} is not there`);
}

function judgedDecision(call: Readonly<{ file: string; io: StopIo; judge: (text: string) => string | null; ask: (why: string) => Judgment }>): Judgment | null {
  const { file, io, judge, ask } = call;
  try {
    const refusal = judge(io.read(file));
    return refusal === null ? null : ask(refusal);
  } catch (err) {
    return ask(`${file} cannot be read (${firstLine(err)})`);
  }
}

/**
 * The refusal of the round-cap planner's `reviewed` that has no usable decision, or null when it has one.
 * @param ticketDir the run's ticket folder
 * @param io the filesystem the check reads
 */
function capDecisionStop(ticketDir: string, io: StopIo): Judgment | null {
  const file = join(ticketDir, CAP_DECISION_FILE);
  const hint = '`{ "decision": "round", "reason": "<the Decision, in words>" }` or `{ "decision": "waiting", "ticket": "<KEY>", "reason": "<what it waits on>" }` (to escalate, write a `needs-human` outcome that names an item of the escalation list instead)';
  const judge = (text: string): string | null => {
    const read = parseCapDecision(text, file);
    return typeof read === "string" ? read : null;
  };
  return decisionFileStop(file, io, { missing: "this is the planner's round for a run at the board's round cap", hint, judge });
}

/**
 * The refusal of a stand-off worker's `reviewed` that changed no pull request's head or description since the round began, or null when something changed or could not be told.
 * @param round the file that records each pull request's head and description when the round began
 * @param io the filesystem and the pull request reader the check uses
 */
function unchangedStop(round: string, io: StopIo): Judgment | null {
  const began = beganPulls(round, io);
  if ("problem" in began) return { verdict: { code: 0, say: [`ticket:hook: ${round} cannot be read (${began.problem}), so the stand-off round's change was not checked and the stop is ALLOWED.`] } };
  for (const [url, then] of Object.entries(began.pulls)) {
    const check = roundCheck(url, then, io);
    if (check !== "same") return roundCheckVerdict(url, check);
  }
  const unchanged = Object.keys(began.pulls);
  return unchanged.length === 0 ? null : unchangedAsk(unchanged);
}

function unchangedAsk(unchanged: string[]): Judgment {
  return { ask: `This round answers a stand-off: the reviewer is still not convinced at an unchanged head after your reply. ${unchanged.join(", ")} has the head and the description it had when the round began, so this is a second reply with no change, which is refused. `
    + `Meet the re-reviewer's reasons: change the code, or the measurement or the evidence they name (push, or change the description), then write reviewed again. If you cannot, stop with a \`needs-human\` outcome that names an item of the escalation list:\n\n${escalationList()}`,
  stuck: `on a stand-off round that changed nothing at ${unchanged.join(", ")}, so this one is allowed and the board's A11-213 flag stands behind it` };
}

function beganPulls(round: string, io: StopIo): { pulls: Record<string, RoundPull> } | { problem: string } {
  try {
    return { pulls: JSON.parse(io.read(round)) as Record<string, RoundPull> };
  } catch (err) {
    return { problem: firstLine(err) };
  }
}

function roundCheck(url: string, then: RoundPull, io: StopIo): "same" | "changed" | "unreadable" {
  const now = io.pull(url);
  if (now === null) return "unreadable";
  const sameBody = typeof then.body !== "string" || bodyHash(now.body) === then.body;
  return now.head === then.head && sameBody ? "same" : "changed";
}

function roundCheckVerdict(url: string, check: "changed" | "unreadable"): Judgment | null {
  return check === "changed" ? null : { verdict: { code: 0, say: [`ticket:hook: ${url} could not be read, so the stand-off round's change was not checked and the stop is ALLOWED.`] } };
}

/**
 * A WAIT-CYCLE ROUND'S `planned` (A11-497). The planner's round for a wait cycle of blockers alone (`cycle-planner-run`, which holds the cycle's blocker relations) must have written its decision (`cycle-decision.json`): one of those relations,
 * which the board stops waiting on, and why. Counted and bounded like every refusal. A mark that cannot be read allows the stop out loud: the board reads the decision again as it settles the round, against the relations it recorded. Null
 * for any other run, and for an outcome that is not `planned`: a `needs-human` that names an item of the escalation list needs no decision.
 * @param ticketDir the run's ticket folder
 * @param read the outcome file as it was read
 * @param read.text its text
 * @param io the filesystem the check reads
 */
export function cycleStop(ticketDir: string, { text }: OutcomeRead, io: StopIo): Judgment | null {
  const mark = join(ticketDir, CYCLE_PLANNER_FILE);
  if (!io.exists(mark)) return null;
  const checked = checkOutcome(text);
  if ("problem" in checked || checked.outcome.kind !== "planned") return null;
  const edges = cycleMarkOf(mark, io);
  if (typeof edges === "string") return { verdict: { code: 0, say: [`ticket:hook: ${edges}, so the wait-cycle round's decision was not checked and the stop is ALLOWED.`] } };
  return cycleDecisionStop(ticketDir, io, edges);
}

function cycleDecisionStop(ticketDir: string, io: StopIo, edges: Exclude<ReturnType<typeof parseCycleMark>, string>): Judgment | null {
  const file = join(ticketDir, CYCLE_DECISION_FILE);
  const hint = `\`{ "from": "<KEY>", "blocker": "<KEY>", "reason": "<one line>" }\`, naming one of ${relationsWords(edges)} (to escalate, write a \`needs-human\` outcome that names an item of the escalation list instead)`;
  const judge = (decided: string): string | null => {
    const read = parseCycleDecision(decided, file, edges);
    return typeof read === "string" ? read : null;
  };
  return decisionFileStop(file, io, { missing: "this is the planner's round for a wait cycle", hint, judge, ends: "planned" });
}

/**
 * The blocker relations the wait-cycle round's mark holds, or the words that say why it cannot be read.
 * @param mark the wait-cycle round's mark file
 * @param io the filesystem the check reads
 */
function cycleMarkOf(mark: string, io: StopIo): ReturnType<typeof parseCycleMark> {
  try {
    return parseCycleMark(io.read(mark), mark);
  } catch (err) {
    return `${mark} cannot be read (${firstLine(err)})`;
  }
}

