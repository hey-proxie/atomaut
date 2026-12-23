// @ts-check
/** A leaf at load time: it does not import work-gate.ts, which imports this file, so the gate's run is passed in. */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateEntryPath } from "./host-config.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { PARKED_LABEL, conditionHolds, declaredWaitsOf, isItemWait, waitFieldsOf, waitItemOf } from "./wait-condition.ts";
import { machineryFlagOn, type CanaryState } from "./org-health/fleet-build-readings.ts";
import type { WaitFacts } from "./wait-condition.ts";
import { notBeforeDate, notBeforeIso } from "./waiting-condition.ts";
import { CLAIM_LABEL, READY_LABEL } from "./claims/claim-labels.ts";
import { ANSWER_PREFIX, BACKLOG_LABEL, BLOCKED_LABEL, NEEDS_CHAIRMAN_LABEL } from "./project-vocabulary.ts";
import { REPO } from "./project-identity.ts";
import { templateFieldsReason } from "./row-claim/template-fields-rule.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { rows } from "./plugins/rows.ts";

/** The label `work-gate.ts` exports as `PARKED_LABEL`; restated because that file imports this one. `unpark-satisfied.test.ts` pins the two equal. */
export const PARKED = "parked";
/** Who reads a row the gate cannot make ready: `product-manager`, the first reader for rows and process (`org-routing-and-timers.md`). */
export const PRODUCT_MANAGER = "product-manager";
/** The line every comment this module writes starts with, so a reader (and a test) can tell its comment from a person's. */
export const COMMENT_MARKER = "<!-- unpark-satisfied -->";
/**
 * The labels that already mean "not pickable", so `ready` beside one is a contradiction. Restated from `ready-label-audit.ts`'s `MUTEX_LABELS`, which cannot be imported here: it reaches `row-claim.ts`, which imports the gate, so the gate's closure would contain the claim. A test pins the two equal.
 */
export const NOT_PICKABLE_BESIDE_READY = Object.freeze(["fleet-gated", "disputed", "decision", "awaiting-merge", BLOCKED_LABEL, "review-only"]);
/** What the promotion's report names as the session, since `row-file --promote` takes one. */
const SESSION = "work-gate";
const ROW_FILE_ENTRY = fileURLToPath(new URL("./row-file.ts", import.meta.url));
const ROW_FILE_REFUSED = 1;
/** The tick's own worktree, named the way a session's launch tree is (`role-<session>`, beside the checkout): `prune-worktrees` treats `role-*` as a tree that is moved between runs, never removed. */
export const TICK_WORKTREE = `role-${SESSION}`;
const GIT_TIMEOUT_MS = 30_000;
const NOT_BEFORE_LINE = /^[ \t]*#{0,6}[ \t]*Not-before:/im;

/**
 * A condition the row declared and its time of becoming true, epoch ms; `null` when nothing dated it (a release fact carries no date of its own).
 */
export type Condition = { text: string, since: number | null };
export type Satisfaction = { verdict: "satisfied", conditions: Condition[] } | { verdict: "untouched", reason: string } | { verdict: "unread", reason: string };
export type FreshRow = { labels: string[], state: string };
export type UnparkIo = { readLabels: (number: number) => FreshRow, setLabels: (number: number, labels: string[]) => void, promote: (number: number) => { ok: true } | { ok: false, refusal: string }, mergedClosers: (number: number) => { number: number, mergedAt: string }[], closedAt: (number: number) => number | null, comment: (number: number, body: string) => void };

/**
 * The label names a row carries.
 * @param row the row as the tick read it, its labels in either shape
 * @returns the names of its labels
 */
const labelsOf = (row: any): string[] => (row?.labels ?? []).map((label: any) => String(label?.name ?? label));

/** @param reason the reason the row is left parked @returns {Satisfaction} */
const untouched = (reason: string): Satisfaction => ({ verdict: "untouched", reason });

/**
 * Every native `blockedBy` edge of the row, all closed once `waitFieldsOf` found no open one.
 * @param row the parked row, whose `blockedBy` nodes are read
 * @param closedAt the close time of an issue by its number, or null when it is not known
 * @returns one condition per edge
 */
const edgeConditions = (row: any, closedAt: (number: number) => number | null): Condition[] => (row.blockedBy?.nodes ?? [])
  .map((node: any) => ({ text: `blockedBy #${node.number} (closed)`, since: closedAt(Number(node.number)) }));

/** @param at the close time, epoch ms, or null when it is not dated @returns the time as ISO text, or a note that it is not dated */
const when = (at: number | null): string => (at === null ? "not dated (read true at this tick)" : new Date(at).toISOString());

/** The refusal `gh-conditional.ts` throws for a read past the tick's cap (`refusalOf`): `gate-budget: refused \`gh <cause>\` at n/60 points`. Restated because the budget is the gate's; `unpark-satisfied.test.ts` makes `meteredRun` throw one and reads it with this. */
export const BUDGET_REFUSAL = /^gate-budget: refused /;
/** How long a row refused for budget is left alone: about six ticks (the tick runs some 26 times an hour), so a row waits minutes and not forever, and an hour holds four attempts and not twenty. */
export const BUDGET_DEFER_MS = 15 * 60_000;
/** The state entry that remembers a deferral between ticks, one object of `<repo>#<number>` to the epoch ms the row may be asked again. Each tick is its own process, so the deferral lives in a file that a later tick reads. */
export const DEFERRED_FILE = "unpark-deferred.json";

/** Which rows are held for budget: `until` is when row `number` may be asked again (`null` when it is not held), `hold` records a deferral. */
export type Deferral = { until: (number: number) => number | null, hold: (number: number, untilMs: number) => void };

export type Unparked = { number: number, to: string, why: string | null };
/** `deferred` is present only when a row was refused for budget this pass, so a pass that deferred nothing is the object it always was. */
export type UnparkResult = { unparked: Unparked[], unread: { number: number, reason: string }[], errors: { number: number, message: string }[], deferred?: { number: number, message: string, until: number }[] };

export type GitExec = (args: string[], cwd: string) => { status: number | null, output: string };
export type TickWorktree = { dir: string } | { refusal: string };

const gitExec: GitExec = (args, cwd) => {
  const ran = spawnSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv(), timeout: GIT_TIMEOUT_MS });
  return { status: ran.status, output: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error?.message ?? ""}`.trim() };
};

/**
 * THE TICK'S SEAM: wrap the wait read (`waitTickFacts`) so that the facts it just read are acted on once, before anything else in the tick reads the rows. `null` (a refused read) un-parks nothing.
 * @template T
 * @param readWaits the wait read this wraps, which returns the tick's facts or null
 * @param deps the seams: the gh runner, the log, the GitHub reads and writes, and the deferrals
 * @param deps.run the gate's gh runner, which throws on failure
 * @param deps.log writes each report line; stderr when absent
 * @param deps.io the GitHub reads and writes; the real gh is used when absent
 * @param deps.defer holds the rows refused for budget; the state file when the real gh is used
 * @returns the wrapped read, which returns what readWaits returned
 */
export function unparkingWaits<T>(readWaits: (input: { prsRead: any[] | null; openRowsRead: any[] | null; now: number; }) => T | null, { run, log = (line) => process.stderr.write(line), io, defer = io === undefined ? fileDeferral() : undefined }: { run: (args: string[]) => string; log?: (line: string) => void; io?: UnparkIo; defer?: Deferral; }): (input: { prsRead: any[] | null; openRowsRead: any[] | null; now: number; }) => T | null {
  return (input) => {
    const waits = readWaits(input);
    if (waits === null || !Array.isArray(input.openRowsRead)) return waits;
    const { facts } = ((waits as unknown) as { facts: import("./wait-condition.ts").WaitFacts });
    reportUnpark(unparkSatisfied({ rows: input.openRowsRead, facts, now: input.now }, io ?? githubIo(run), defer), log);
    return waits;
  };
}

/**
 * THE REAL WORLD, through the gate's own `gh` runner (`(args) => stdout`, which throws on failure, so every failure here is an error NAMING the row in `unparkSatisfied`).
 * A row of another tracker is routed to product-manager rather than promoted, since `row-file --promote` acts only on the home tracker. A close time that cannot be read is not a reason to leave a row parked; the comment says it is not dated.
 * @param run the gate's gh runner, which returns stdout and throws on failure
 * @param deps the seams for the real world
 * @param deps.worktree where the promotion runs from, a seam for a test that builds its own checkout
 * @param deps.repo the repository of the rows this reads and writes; the home tracker when absent
 * @returns the GitHub reads and writes that unparkSatisfied uses
 */
export function githubIo(run: (args: string[]) => string, { worktree = tickWorktree, repo = REPO }: { worktree?: () => TickWorktree; repo?: string; } = {}): UnparkIo {
  return {
    readLabels: (number) => rows().rowLabelsAndStateOf({ repo, number, run }),
    setLabels: (number, labels) => { rows().setRowLabels({ repo, number, labels, run }); },
    promote: (number) => (repo === REPO ? promoteViaModule(number, worktree) : { ok: false, refusal: `\`row-file --promote\` acts only on ${REPO}, the home tracker, so ${repo}#${number} cannot be promoted by the tick` }),
    mergedClosers: (number) => mergedClosersOf(number, run, repo),
    closedAt: (number) => {
      try {
        return rows().closedAtOf({ repo, number, run });
      } catch (cause) {
        process.stderr.write(`unpark-satisfied: could not date the close of #${number} (${cause instanceof Error ? cause.message.split("\n")[0] : cause}); the comment says "not dated"\n`);
        return null;
      }
    },
    comment: (number, body) => { rows().commentOnIssue({ repo, issue: number, body, run }); },
  };
}

/**
 * THE LINKED WORKTREE THE TICK OWNS: `role-work-gate`, beside the checkout the tick's code runs from, detached at that checkout's HEAD so the tree holds the code that is running. Created when absent;
 * moved to HEAD when it is detached and clean (best effort: a tree that cannot move is still a launch directory); a registration whose directory is gone is pruned first, which is what "stale" means
 * here. A directory of that name that is NOT one of this repository's worktrees is refused by name and never removed or reused: it is somebody's.
 * The tick's other children carry no launch guard and need none.
 * @param [deps] the seams: where the code runs from, and how git and the filesystem are read
 * @param deps.git the GitExec that runs git in a directory
 * @param deps.exists whether a path exists
 * @param deps.codeDir where the code runs from, a seam so a test can build its own checkout
 * @returns the worktree's directory, or the refusal that says why there is none
 */
export function tickWorktree({ git = gitExec, exists = existsSync, codeDir = dirname(fileURLToPath(import.meta.url)) }: { git?: GitExec; exists?: (path: string) => boolean; codeDir?: string; } = {}): TickWorktree {
  const top = git(["rev-parse", "--show-toplevel"], codeDir);
  const head = git(["rev-parse", "HEAD"], codeDir);
  if (top.status !== 0 || head.status !== 0) return { refusal: `the checkout ${codeDir} runs from could not be read (${(top.status !== 0 ? top : head).output.split("\n")[0]})` };
  const checkout = top.output;
  const dir = join(dirname(checkout), TICK_WORKTREE);
  git(["worktree", "prune"], checkout);
  if (!exists(dir)) {
    const made = git(["worktree", "add", "--detach", dir, head.output], checkout);
    return made.status === 0 ? { dir } : { refusal: `could not create ${dir} (${made.output.split("\n")[0]})` };
  }
  const listed = git(["worktree", "list", "--porcelain"], checkout).output.split("\n");
  if (!listed.includes(`worktree ${dir}`)) return { refusal: `${dir} exists and is not a worktree of ${checkout}: left alone, and nothing was run from it` };
  const detached = git(["symbolic-ref", "-q", "HEAD"], dir).status !== 0;
  const clean = git(["status", "--porcelain", "--untracked-files=no"], dir).output === "";
  if (detached && clean) git(["checkout", "--quiet", "--detach", head.output], dir);
  return { dir };
}

/**
 * PROMOTE THROUGH THE ACT THAT OWNS IT, `row-file --promote` (the Status move, the label set, the read-back), as a child process: the module is a CLI whose `main` runs on load. It runs FROM
 * `worktree()`, and the line saying which tree ran it is written before the child starts. Exit `1` is a REFUSAL with nothing changed, which is the failing check; any other non-zero
 * (`2`: written, unconfirmed) is an error, not a refusal to route. No tree to run from is a refusal too: the row is routed to `product-manager` WITH that reason, not left as a plain `backlog` row.
 * `row-file` refuses a launch from a checkout whose `.git` is a directory, and the tick runs from its primary checkout, so the promotion runs from the tick's own worktree. The guard stays as it is.
 * @param number the row to promote
 * @param worktree the function that gives the tree to run the promotion from
 * @returns ok, or a refusal with the reason it was not promoted
 */
export function promoteViaModule(number: number, worktree: () => TickWorktree = tickWorktree): { ok: true; } | { ok: false; refusal: string; } {
  const launch = worktree();
  if ("refusal" in launch) return { ok: false, refusal: `the tick has no linked worktree to run \`row-file --promote=${number}\` from: ${launch.refusal}` };
  process.stderr.write(`unpark-satisfied: row-file --promote=${number} runs from the tick's worktree ${launch.dir}\n`);
  const result = spawnSync(process.execPath, [ROW_FILE_ENTRY, `--promote=${number}`, `--session=${SESSION}`], { encoding: "utf8", cwd: launch.dir });
  if (result.status === 0) return { ok: true };
  const said = String(result.stderr).trim();
  if (result.status === ROW_FILE_REFUSED) return { ok: false, refusal: said.replace(/^row-file: REFUSING to promote -- /, "") };
  throw new Error(`\`row-file --promote=${number}\` exited ${result.status}: ${said}`);
}

/**
 * THE MERGED PULL REQUESTS THAT NAME THE ROW (`closedByPullRequestsReferences`, GitHub's own resolution of a `Closes #n`, never a regex over a body). THROWS on a failed call or a shape it does not
 * recognise: an empty answer read off a refused call would say "nothing merged" and offer a row with nothing to build.
 * @param number the row's number
 * @param run the gate's gh runner, which returns stdout and throws on failure
 * @param repo the row's own repository
 * @returns the merged pull requests that name the row
 */
export function mergedClosersOf(number: number, run: (args: string[]) => string, repo: string = REPO): { number: number; mergedAt: string; }[] {
  return rows().mergedClosersOf({ repo, number, run });
}

/**
 * @param result what the pass did
 * @param log writes each line of the report
 */
export function reportUnpark(result: UnparkResult, log: (line: string) => void) {
  for (const { number, to, why } of result.unparked) log(`DID unpark #${number} -> ${to}${why === null ? "" : ` (answer:${PRODUCT_MANAGER}: ${why.split("\n")[0]})`} -- every condition it declared is true\n`);
  for (const { number, message, until } of result.deferred ?? []) log(`DEFERRED unpark #${number}: ${message}; not asked again until ${new Date(until).toISOString()}\n`);
  for (const { number, message } of result.errors) log(`COULD NOT unpark #${number}: ${message}\n`);
}

/**
 * UN-PARK EVERY PARKED ROW WHOSE EVERY CONDITION IS TRUE. A failure on one row is an error NAMING that row and the pass goes on: a refused read is never a skipped row nobody hears about,
 * and never stops the others.
 * A row `defer` holds is not asked at all until its time, and a refusal for budget (`BUDGET_REFUSAL`) holds the row for `BUDGET_DEFER_MS` instead of being an error; with no `defer` a refusal is an error as it was.
 * Each row un-parked has its `labels` in `rows` set to the labels it now carries, so a later reader of the same list (the board audit) does not count it again.
 * @param input the rows to read, the facts the tick read, and the clock
 * @param input.rows the open rows, each un-parked one updated in place
 * @param input.facts the facts the tick read
 * @param input.now the clock, epoch ms
 * @param io the GitHub reads and writes
 * @param defer the rows held for budget, or none
 * @returns what the pass did
 */
export function unparkSatisfied({ rows, facts, now }: { rows: any[]; facts: import("./wait-condition.ts").WaitFacts; now: number; }, io: UnparkIo, defer?: Deferral): UnparkResult {
  const result: UnparkResult = { unparked: [], unread: [], errors: [] };
  for (const row of rows) {
    const number = Number(row.number);
    const satisfaction = readSatisfaction(row, facts, now, io.closedAt);
    if (satisfaction.verdict === "unread") result.unread.push({ number, reason: satisfaction.reason });
    if (satisfaction.verdict !== "satisfied") continue;
    if ((defer?.until(number) ?? 0) > now) continue;
    const outcome = unparkRow({ row, conditions: satisfaction.conditions, number, io, now, defer });
    if (outcome.unparked !== undefined) { row.labels = outcome.labels; result.unparked.push(outcome.unparked); }
    if (outcome.deferred !== undefined) result.deferred = [...(result.deferred ?? []), outcome.deferred];
    if (outcome.failed !== undefined) result.errors.push(outcome.failed);
  }
  return result;
}

function unparkRow({ row, conditions, number, io, now, defer }: { row: any; conditions: Condition[]; number: number; io: UnparkIo; now: number; defer: Deferral | undefined; }): { unparked?: Unparked; labels?: string[] | { name: string; }[]; deferred?: { number: number; message: string; until: number }; failed?: { number: number; message: string }; } {
  try {
    const done = transition(row, conditions, io, now);
    return done === null ? {} : { unparked: done.unparked, labels: labelsShapedAs(row.labels, done.labels) };
  } catch (error) {
    return unparkFailure({ error, number, now, defer });
  }
}

/**
 * A refusal for the tick's read budget defers the row for `BUDGET_DEFER_MS`, because asking again each tick only repeats the reads that were admitted before the refusal. Any other error names the row and is asked again next tick.
 * @param failure the row, the error it threw, and the clock
 * @param failure.error what the transition threw
 * @param failure.number the row's number
 * @param failure.now the clock, epoch ms
 * @param failure.defer the deferrals, or none
 * @returns the row's failure, or its deferral when the refusal was for budget
 */
function unparkFailure({ error, number, now, defer }: { error: unknown; number: number; now: number; defer: Deferral | undefined; }): { deferred?: { number: number; message: string; until: number }; failed?: { number: number; message: string }; } {
  const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
  if (defer !== undefined && BUDGET_REFUSAL.test(message)) {
    defer.hold(number, now + BUDGET_DEFER_MS);
    return { deferred: { number, message, until: now + BUDGET_DEFER_MS } };
  }
  return { failed: { number, message } };
}

/**
 * IS EVERY CONDITION THIS PARKED ROW DECLARES TRUE? Pure: the facts are the ones the tick read, and `closedAt` only dates an edge for the comment (an edge carries no close time).
 * An unreadable condition is never true, so the row stays parked and is listed as unread. A row that declares no condition stays parked, since un-parking it would hide a park with no reason. Only the other wait fields keep a row parked, because the parked field is the one this module lifts.
 * @param row the parked row, with its body and its declared waits
 * @param facts the facts the tick read
 * @param now the clock, epoch ms
 * @param closedAt the close time of an issue by its number, used only for the comment; null when it is not known
 * @returns the verdict: satisfied with its conditions, untouched with a reason, or unread
 */
export function readSatisfaction(row: any, facts: import("./wait-condition.ts").WaitFacts, now: number, closedAt: (number: number) => number | null = () => null): Satisfaction {
  const skipped = notOurs(labelsOf(row));
  if (skipped !== null) return untouched(skipped);
  const item = waitItemOf(row, "row");
  const standing = waitFieldsOf(item, now).filter((f) => f.kind !== PARKED_LABEL).map((f) => f.label ?? f.kind);
  if (standing.length > 0) return untouched(`still waiting on ${standing.join(", ")}`);
  if (NOT_BEFORE_LINE.test(String(row.body ?? "")) && notBeforeDate(row.body) === null) return untouched("a `Not-before:` line the gate cannot read");
  const readings = declaredWaitsOf(item).waits.map((wait) => ({ wait, holds: conditionHolds(wait, facts) }));
  const unread = readings.find((r) => r.holds === null && r.wait.state !== "manual" && r.wait.state !== "unreadable");
  if (unread) return { verdict: "unread", reason: `\`Waiting-for: ${unread.wait.text}\` could not be read this tick` };
  const open = readings.find((r) => r.holds !== true);
  if (open) return untouched(`\`Waiting-for: ${open.wait.text}\` is not true`);
  const conditions = [...notBeforeConditions(row, now), ...edgeConditions(row, closedAt),
    ...readings.map((r) => ({ text: `Waiting-for: ${r.wait.text}`, since: becameTrueAt(r.wait, facts) }))];
  return conditions.length === 0 ? untouched("declares no condition (a park with no reason is a different finding)") : { verdict: "satisfied", conditions };
}

/**
 * The `Not-before:` the row declares, which `waitFieldsOf` has already shown to be in the past.
 * @param row the parked row
 * @param now the clock, epoch ms
 * @returns the condition, or none when the row declares no `Not-before:` that has passed
 */
function notBeforeConditions(row: any, now: number): Condition[] {
  const declared = notBeforeDate(row.body);
  if (declared === null) return [];
  const at = Date.parse(notBeforeIso(declared));
  return at <= now ? [{ text: `Not-before: ${declared}`, since: at }] : [];
}

/**
 * When the item the wait names closed, or its label changed (the bound `staleWaits` uses).
 * @param wait the declared wait
 * @param facts the facts the tick read
 * @returns the time, or null for a wait that is not about an item
 */
function becameTrueAt(wait: any, facts: import("./wait-condition.ts").WaitFacts): number | null {
  if (!isItemWait(wait)) return null;
  const fact = facts.items[wait.key];
  return wait.state === "labelled" || wait.state === "unlabelled" ? fact.changedAt : fact.resolvedAt;
}

/** @param labels @returns {string | null} why the row is not this module's to touch, or null */
function notOurs(labels: string[]): string | null {
  if (!labels.includes(PARKED)) return "not parked";
  if (labels.includes(NEEDS_CHAIRMAN_LABEL)) return `carries \`${NEEDS_CHAIRMAN_LABEL}\`: whether the next act is the chairman's is a judgement a row marks`;
  if (labels.includes(CLAIM_LABEL)) return `claimed (\`${CLAIM_LABEL}\`): un-parking it would leave \`${READY_LABEL}\` beside a claim`;
  return null;
}

/**
 * ONE TRANSITION: re-read, decide, write `backlog`, promote or route, comment.
 * The parked label is removed before the promotion runs, so a crash leaves a plain backlog row, never a ready row still carrying parked. The comment is written last, once the labels have landed, so a row that failed to move has not announced that it did.
 * A transitioned row no longer carries parked, so a second tick writes nothing. A lane row is un-parked like any other, and is not offered to another session.
 * @param row the parked row as the tick read it
 * @param conditions the conditions that are true
 * @param io the GitHub reads and writes
 * @param now the clock, epoch ms
 * @returns what was done and the labels the row now carries; `null` when the row changed under us and is left alone
 */
function transition(row: any, conditions: Condition[], io: UnparkIo, now: number): { unparked: Unparked; labels: string[]; } | null {
  const number = Number(row.number);
  const fresh = io.readLabels(number);
  if (fresh.state !== "OPEN" || notOurs(fresh.labels) !== null) return null;
  const kept = fresh.labels.filter((label) => label !== PARKED && label !== BACKLOG_LABEL);
  let why = ineligibility(row, fresh.labels, io.mergedClosers);
  io.setLabels(number, [BACKLOG_LABEL, ...kept]);
  let after = [BACKLOG_LABEL, ...kept];
  if (why === null) {
    const promoted = io.promote(number);
    if (promoted.ok) after = [READY_LABEL, ...kept];
    else why = promoted.refusal;
  }
  if (why !== null) {
    after = [BACKLOG_LABEL, `${ANSWER_PREFIX}${PRODUCT_MANAGER}`, ...kept];
    io.setLabels(number, after);
  }
  const to = why === null ? READY_LABEL : BACKLOG_LABEL;
  io.comment(number, commentFor({ to, conditions, why, now }));
  return { unparked: { number, to, why }, labels: after };
}

/** `labels` in the shape the tick read a row's labels in, `read`: names, or `{ name }` objects. PURE. @param {any} read @param {string[]} labels */
function labelsShapedAs(read: any, labels: string[]): string[] | { name: string; }[] {
  return labels.map((name) => (typeof read?.[0] === "string" ? name : { name })) as string[] | { name: string; }[];
}

/**
 * @param input @returns {string} the one comment a transition writes
 * @param input.to the string
 * @param input.conditions the list of Condition
 * @param input.why the string or literal
 * @param input.now the number
 */
export function commentFor({ to, conditions, why, now }: { to: string; conditions: Condition[]; why: string | null; now: number; }): string {
  const lines = conditions.map((c) => `- \`${c.text}\` -- true since ${when(c.since)}`);
  const head = `${COMMENT_MARKER}\n**Un-parked by the tick** (${homeProjectDeclaration().tracker[0].repo}#4050): every condition this row declared is now true, read at ${new Date(now).toISOString()}.\n\n${lines.join("\n")}\n\n`;
  if (to === READY_LABEL) return `${head}It passed the checks a \`${READY_LABEL}\` row must pass, so it is promoted: \`${PARKED}\` -> \`${READY_LABEL}\`.`;
  return `${head}It does NOT pass the check a \`${READY_LABEL}\` row must pass: ${why}\n\nSo it is \`${BACKLOG_LABEL}\` with \`${ANSWER_PREFIX}${PRODUCT_MANAGER}\`, not offered half-formed. Fix that, then promote it (\`row-file --promote=<n>\`) and remove the answer label.`;
}

/**
 * THE CHECKS A `ready` ROW MUST PASS: the first that fails, in words, or `null`. These are the checks `ready-label-audit.ts` applies to a ready row. The merged-closer check is its conservative form: any merged pull request naming the row sends it to product-manager, even one reopened after its merge, which is a refuted fix for product-manager to look at.
 * @param row the parked row
 * @param labels the row's labels, read fresh
 * @param mergedClosers reads the merged pull requests that name the row
 */
export function ineligibility(row: any, labels: string[], mergedClosers: UnparkIo["mergedClosers"]): string | null {
  const number = Number(row.number);
  const blocking = NOT_PICKABLE_BESIDE_READY.filter((label) => labels.includes(label));
  if (blocking.length > 0) return `it carries ${blocking.map((label) => `\`${label}\``).join(", ")}, which already mean "not pickable" beside \`${READY_LABEL}\``;
  const incomplete = templateFieldsReason(String(row.body ?? ""), number);
  if (incomplete) return incomplete;
  const [merged] = mergedClosers(number);
  return merged ? `PR #${merged.number} (merged ${merged.mergedAt}) already names it, so there may be nothing left to build` : null;
}

/**
 * THE DEFERRALS OF ONE REPOSITORY, in a file. Read on first use and written whenever a row is held (entries already past are dropped then, so the file does not grow); a file that cannot be read is
 * "nothing is held", and one that cannot be written leaves the row to be asked again next tick, which is what happened before this existed, said on stderr rather than swallowed.
 * @param path where the file is; the deferral state entry when absent
 * @param repo the repository whose deferrals these are
 * @param io reads and writes the file; a seam for a test
 * @param io.read reads the file's text
 * @param io.write writes the file's text
 */
export function fileDeferral(
  path?: string,
  repo: string = REPO,
  io: { read: (path: string) => string; write: (path: string, text: string) => void } = { read: (p) => readFileSync(p, "utf8"), write: (p, text) => { writeFileSync(`${p}.tmp`, text); renameSync(`${p}.tmp`, p); } },
): Deferral {
  let loaded: Record<string, number> | null = null;
  const where = () => path ?? stateEntryPath(DEFERRED_FILE);
  const load = (): Record<string, number> => {
    if (loaded !== null) return loaded;
    try {
      const parsed = JSON.parse(io.read(where()));
      loaded = Object.fromEntries(Object.entries(parsed ?? {}).filter((entry): entry is [string, number] => Number.isFinite(entry[1])));
    } catch {
      loaded = {};
    }
    return loaded;
  };
  return {
    until: (number) => load()[`${repo}#${number}`] ?? null,
    hold: (number, untilMs) => {
      const now = Date.now();
      const kept = Object.fromEntries(Object.entries(load()).filter(([, until]) => until > now));
      loaded = { ...kept, [`${repo}#${number}`]: untilMs };
      try {
        io.write(where(), `${JSON.stringify(loaded)}\n`);
      } catch (cause) {
        process.stderr.write(`unpark-satisfied: could not keep the deferral of ${repo}#${number} (${cause instanceof Error ? cause.message.split("\n")[0] : cause}); it is asked again next tick\n`);
      }
    },
  };
}

/** The machinery flag that turns the other-tracker pass on. Its ONLY home is the `rows.autoUnpark` record in `machinery-canary.json` (default OFF): a `rows.autoUnpark` key in a project's `project.json` is never read, so setting it there does nothing. Off reads and writes nothing for another tracker's rows; the home pass is not behind it. */
export const AUTO_UNPARK_FLAG = "rows.autoUnpark";

/**
 * THE SAME PASS FOR EACH OTHER DECLARED TRACKER: `otherScopeTicks` ticks those rows, and the seam above reads the home
 * repository only, so nothing visited them. Each row is handed over WITH ITS OWN REPOSITORY on it, so its `Waiting-for:` lines are qualified against that repository (`ownedBy`) and never
 * answer from the home one; a reference the facts do not hold is unknown, which keeps the row parked. A failed read names the tracker and the pass goes on with the others.
 * @param options the whole object of the pass
 * @param options.state the machinery state the flag is read from
 * @param options.scopes each other tracker's repository and its open rows, or null when they were not read
 * @param options.facts the facts the tick read
 * @param options.now the clock, epoch ms
 * @param options.run the gate's gh runner
 * @param options.log writes each line of the report
 * @param options.deferralOf the deferrals of one repository
 */
export function unparkOtherTrackers({ state, scopes, facts, now, run, log, deferralOf = (repo) => fileDeferral(undefined, repo) }: { state: CanaryState; scopes: { repo: string; rows: any[] | null; }[]; facts: WaitFacts | null; now: number; run: (args: string[]) => string; log: (line: string) => void; deferralOf?: (repo: string) => Deferral; }): void {
  if (!machineryFlagOn(state, AUTO_UNPARK_FLAG)) return;
  for (const { repo, rows } of scopes) {
    if (!Array.isArray(rows)) {
      log(`unpark-satisfied: ${repo} rows were not read; its parked rows stay parked this tick\n`);
      continue;
    }
    const tagged = rows.map((row) => ({ ...row, repoKey: repo, repo }));
    const result = unparkSatisfied({ rows: tagged, facts: facts ?? { items: {} }, now }, githubIo(run, { repo }), deferralOf(repo));
    reportUnpark(result, log);
    for (const { number, reason } of result.unread) log(`unpark-satisfied: ${repo}#${number} is parked and NOT un-parked: ${reason}\n`);
  }
}

/**
 * THE WAIT READ MUST SEE EVERY TRACKER'S OPEN ROWS, not only the home one's. `waitTickFacts` builds its items from the lists it is given, so a
 * non-home row's `Waiting-for:` is never read unless that row is in the list, and `unparkOtherTrackers` would then find its reference unknown. Each row arrives tagged
 * with its own repository (`readLanes`), which qualifies its waits (`ownedBy`). A refused read of another tracker contributes nothing, so its references stay unknown.
 * `null` (a refused home read) stays `null`. With `rows.autoUnpark` OFF the list is the home one alone, so the facts the tick reads are the ones it always read.
 * @param openRowsRead the home tracker's open rows
 * @param otherScopes each other tracker's scope and its open rows
 * @param state the machinery state the flag is read from
 */
export function withTrackerRows(openRowsRead: any[] | null, otherScopes: { scope: { tracker: unknown; }; read: { openRows: any[] | null; }; }[], state: CanaryState): any[] | null {
  if (openRowsRead === null || !machineryFlagOn(state, AUTO_UNPARK_FLAG)) return openRowsRead;
  return [...openRowsRead, ...otherScopes.flatMap(({ scope, read }) => (scope.tracker === null || !Array.isArray(read.openRows) ? [] : read.openRows))];
}
