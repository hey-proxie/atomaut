#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: worker:stop-hook -- the `Stop` hook every claimed worker is started with: it will not let a turn end on no open pull request and no declared state
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { FAILURE_LEDGER_FILE, recordFailure } from "./failure-ledger.ts";
import type { Declaration, Gh, RowComment, RowLook } from "./worker-state.ts";
import { DEFAULT_ANSWERER, WORKER_STATE_DIR, applyBlocked, ghRowLook, isWorkerSession, lastDeliveredTo, readDeclarations, resolveBlockedRow, rulingOn, writeDeclaration } from "./worker-state.ts";
import { githubTicketAdapter } from "./ticket-port/github-adapter.ts";
import { rows } from "./plugins/rows.ts";

/** Refusals in a row for one claimed row before the stop is allowed. The chairman's number (a11ign#4957): two. */
export const MAX_REFUSALS = 2;

/** The directory, under the host's state directory, holding one `<session>.json` count per worker. Beside `worker-state/`, never in it (see the header). */
export const STOP_HOOK_DIR = "worker-stop-hook";

/** The failure-ledger key of a stop the bound allowed: the worker ended a turn on a loose end the hook could not get it to close. */
export const STOP_HOOK_BOUND_KIND = "stop-hook-bound";

/** What Claude Code writes to a `Stop` hook's stdin; only the fields read here are typed. */
export type HookPayload = { stop_hook_active?: boolean };

/** A tracker as `project.json` declares it: the key a worker's name carries and the repository its rows live in. */
export type TrackerRef = { key: string; repo: string };

/** A pull request as `gh pr list --json number,state,headRefName,title,labels,body` prints it, with the `repo` it was listed from (the live read sets it). */
export type StopPr = { number?: number; state?: string; headRefName?: string; title?: string; labels?: ({ name?: string } | string)[]; body?: string; repo?: string };

/**
 * Claude Code is already continuing because of this hook's last refusal. ONE definition, so the pure half and the entry honour it the same way. Allowed, so the hook can never be the loop by itself.
 * @param payload the hook's payload
 */
export const isContinuing = (payload: HookPayload): boolean => payload.stop_hook_active === true;

/** The ownership question, as `pr-ownership.ts`'s `ownsPr` asks it; a seam so the pure half needs no project declaration. */
export type OwnsPr = (claim: { row: number; branch: null; session: string; trackerRepo: string; soleHolder: true }, pr: StopPr) => boolean;

/** Everything the hook reads from outside itself. `prs` THROWS when the board could not be read, which is not "no pull requests". `regionRepos` is the code repositories the row's `## Region` names, and THROWS when the row or its Region cannot be read. `gh` is what the bound writes the declaration through, and the two prefixes are the project's labels (`project-vocabulary.ts`), passed in so the pure half does not load the project. */
export type Seams = { session: string | null; trackers: readonly TrackerRef[]; stateDir: string; now: number; prs: (repo: string) => StopPr[]; regionRepos: (claim: { row: number; repo: string }) => string[]; owns: OwnsPr; gh: Gh; answerPrefix: string; sessionPrefix: string };

export type HookResult = { code: 0 | 2; say: string[] };

/**
 * The row as `worker:state blocked <row>` and the ledger spell it: `853` for the first tracker's, `agent-org#853` for another's.
 * @param key the tracker's key, empty for the first tracker
 * @param row the row's number
 */
const rowWord = (key: string, row: number): string => (key === "" ? String(row) : `${key}#${row}`);

type Count = { row: string; refusals: number };

/**
 * The reason the bound declares: today's text, or, after a block that was answered, that block's first line named.
 * @param answered the block that was answered, or null when none was
 */
const boundReason = (answered: { reason: string } | null): string =>
  answered === null
    ? `ended its turn after ${MAX_REFUSALS} refusals of worker:stop-hook with no pull request and no declaration; nothing says what it was waiting for`
    : `second bound after an answered block (${answered.reason}); the turn ended again with no pull request and no declaration`;

/**
 * The hook. Exit 0 allows the stop (and may say why on stderr); exit 2 refuses it with the reason on stderr; anything else Claude Code treats as a failed hook that
 * does not block, so a crash here fails open and a throw is turned into a said allowance below rather than left to be one.
 * @param stdin the hook's payload, as read from stdin
 * @param argv the command-line arguments
 * @param env the environment
 * @param seams the seams to run with, the live ones when omitted
 */
export async function main(stdin: string, argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, seams: (argv: string[], env: NodeJS.ProcessEnv) => Promise<Seams> = liveSeams): Promise<HookResult> {
  const parsed = parsePayload(stdin);
  if ("unreadable" in parsed) return { code: 0, say: [`worker:stop-hook: the hook payload could not be read (${parsed.unreadable}), so the stop is ALLOWED.`] };
  if (isContinuing(parsed.payload)) return { code: 0, say: [] };
  try {
    return runHook(parsed.payload, await seams(argv, env));
  } catch (err: any) {
    return { code: 0, say: [`worker:stop-hook: could not ask (${String(err?.message ?? err).split("\n")[0]}), so the stop is ALLOWED.`] };
  }
}

/**
 * The seams the real hook runs with, each imported when it is first needed (`worker-state.ts`'s rule): a hook that is allowed on `stop_hook_active` pays for none. `gh` is made when a call is made, so a code host that cannot be loaded fails that call, which every read allows the stop on, rather than the hook. `owns` is `ownsPr` plus the Closes rung, which `ownsPr` does not read: a pull request whose body closes the row by its reference, or by a bare number in the repository the pull request is listed in. A bare Region path belongs to the first code repository, as `region-paths.ts` reads it, and a key the declaration does not list names no repository.
 * @param argv the command-line arguments
 * @param env the environment
 */
async function liveSeams(argv: string[], env: NodeJS.ProcessEnv): Promise<Seams> {
  let session = sessionFlag(argv);
  if (session === null) {
    const { resolveSender, defaultRun } = await import("./prompt-session.ts");
    session = resolveSender(defaultRun, env.HERDR_WORKSPACE_ID);
  }
  const { stateEntryPath } = await import("./host-config.ts");
  const { homeProjectDeclaration } = await import("./project-config.ts");
  const { ownsPr } = await import("./pr-ownership.ts");
  const { closedRefsOf } = await import("./board-truth-audit.ts");
  const { declaredRegionFiles, splitRegionEntry } = await import("./region-paths.ts");
  const { ANSWER_PREFIX, SESSION_PREFIX } = await import("./project-vocabulary.ts");
  const gh: Gh = (args) => rows().runnerWith({ timeoutMs: 20_000, maxBuffer: 1024 * 1024, echo: false })(args);
  const { code } = homeProjectDeclaration();
  return {
    session, stateDir: stateEntryPath(""), now: Date.now(), trackers: homeProjectDeclaration().tracker,
    prs: (repo) => pullsOfRepository(repo, gh),
    owns: (claim, pr) => ownsPr(claim, pr) !== null || closedRefsOf(pr.body).some((ref) => ref.number === claim.row && (ref.repo ?? pr.repo) === claim.trackerRepo),
    regionRepos: (claim) => {
      const fact = ghRowLook(gh)(claim.repo, claim.row);
      if (fact === null) throw new Error(`${claim.repo} has no row ${claim.row}`);
      const repos = (declaredRegionFiles(fact.body ?? "") ?? []).map((entry) => code.find((repository) => repository.key === splitRegionEntry(entry).key)?.repo);
      return [...new Set(repos.filter((repo): repo is string => repo !== undefined))];
    },
    gh, answerPrefix: ANSWER_PREFIX, sessionPrefix: SESSION_PREFIX,
  };
}

/**
 * `--session=<label>`, the one flag, for a caller outside a herdr workspace (the same flag `worker:state` takes).
 * @param argv the command-line arguments
 */
function sessionFlag(argv: string[]): string | null {
  const flag = argv.find((arg) => arg.startsWith("--session="));
  return flag === undefined ? null : flag.slice("--session=".length);
}

/**
 * The newest hundred pull requests of `repo`, in any state, each with the repository it was listed from. The code host lists them; THROWS when it cannot, which is not "no pull requests" (the hook allows the stop and
 * says it could not read them).
 * @param repo the repository whose pull requests are listed
 * @param gh the `gh` runner the listing goes through
 */
export function pullsOfRepository(repo: string, gh: Gh): StopPr[] {
  return (rows().pullsListedForStop({ repo, limit: 100, run: gh }) as StopPr[]).map((pr) => ({ ...pr, repo }));
}

/**
 * The payload as the hook receives it. A body that is not a JSON object is NOT a refusal's licence and not a crash: the stop is allowed and the body is said.
 * @param text the payload as the hook received it
 * @returns the payload, or the reason it could not be read
 */
export function parsePayload(text: string): { payload: HookPayload } | { unreadable: string } {
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { unreadable: "it is not a JSON object" };
    return { payload: { stop_hook_active: (parsed as HookPayload).stop_hook_active === true } };
  } catch (err: any) {
    return { unreadable: String(err?.message ?? err).split("\n")[0] };
  }
}

/**
 * The decision, and its effects on the count file and the failure ledger. Never throws: every read that fails is an allowance that says so. A declaration counts as fresh from the session's last delivered turn, the boundary the gate uses, and the hook asks only whether one was made, never whether it still holds. A merged pull request is the row's deliverable landed, and refusing a turn after it would send the worker looking for something to declare. A deliverable whose Region names another code repository is its pull request there, so only the repositories the Region names are asked. A read that fails allows the stop and says why, since absence is not proof, and a hook that refused on what it could not read would refuse every worker the day GitHub is down.
 * @param payload the hook's payload
 * @param seams the host's answers
 */
export function runHook(payload: HookPayload, seams: Seams): HookResult {
  const allow = (...say: string[]): HookResult => ({ code: 0, say });
  if (isContinuing(payload)) return allow();
  const { session, stateDir } = seams;
  if (session === null || !isWorkerSession(session)) return allow();
  const claim = claimedRowOf(session, seams.trackers);
  if (claim === null) return allow();

  const declarations = readDeclarations(`${stateDir}/${WORKER_STATE_DIR}`);
  if (declarations === null) return allow(`worker:stop-hook: the declarations in ${stateDir}/${WORKER_STATE_DIR} could not be read, so the stop of ${session} is ALLOWED (UNREAD, which is not "no declaration").`);
  const turnStartedAt = lastDeliveredTo(wakeLedgerText(`${stateDir}/wake-ledger`), session) ?? 0;
  const declared = declarations.byClaimant.get(session);
  const countPath = `${stateDir}/${STOP_HOOK_DIR}/${session}.json`;
  const row = rowWord(claim.key, claim.row);
  if (declared !== undefined && declared.at >= turnStartedAt) return satisfiedResult(session, countPath, row);

  let prs: StopPr[];
  try {
    prs = seams.prs(claim.repo);
  } catch (err: any) {
    return allow(`worker:stop-hook: the pull requests of ${claim.repo} could not be read (${errText(err)}), so the stop of ${session} is ALLOWED (UNREAD, which is not "no pull request").`);
  }
  const mine = { row: claim.row, branch: null, session, trackerRepo: claim.repo, soleHolder: true } as const;
  const ownedByRow = (pr: StopPr): boolean => (pr.state === "OPEN" || pr.state === "MERGED") && seams.owns(mine, pr);
  if (prs.some(ownedByRow)) return satisfiedResult(session, countPath, row);

  let elsewhere: string[];
  try {
    elsewhere = seams.regionRepos(claim).filter((repo) => repo !== claim.repo);
  } catch (err: any) {
    return allow(`worker:stop-hook: the \`## Region\` of ${claim.repo}#${claim.row} could not be read (${errText(err)}), so the stop of ${session} is ALLOWED (UNREAD, which is not "no pull request").`);
  }
  const scan = scanElsewhere(elsewhere, seams, ownedByRow);
  if (scan.owned) return satisfiedResult(session, countPath, row);
  if (scan.unread.length > 0) return allow(`worker:stop-hook: the pull requests of ${scan.unread.join(", ")} could not be read, so the stop of ${session} is ALLOWED (UNREAD, which is not "no pull request").`);

  return decideRefusalStop({ session, stateDir, claim, seams, countPath, row });
}

/**
 * The repositories the row's `## Region` names that are not the row's own, each asked for its open pull requests: `owned` is true the moment one of them
 * holds a pull request the row owns, and `unread` names the repositories whose pull requests could not be read. `elsewhere` are the other repositories,
 * `seams` the host's answers and `ownedByRow` the test a pull request is the row's deliverable. A row whose work goes to a repository its Region does not name reads as having no pull request, so it is refused up to the bound and then allowed; the declaration is the way out, and it is what the message names.
 */
function scanElsewhere(elsewhere: string[], seams: Seams, ownedByRow: (pr: StopPr) => boolean): { owned: boolean; unread: string[] } {
  const unread: string[] = [];
  for (const repo of elsewhere) {
    let listed: StopPr[];
    try { listed = seams.prs(repo); } catch (err: any) { unread.push(`${repo} (${errText(err)})`); continue; }
    if (listed.some(ownedByRow)) return { owned: true, unread };
  }
  return { owned: false, unread };
}

/** What the refusal bound settles on: the stopped session `session`, the state directory `stateDir`, the row's claim `claim`, the host's answers `seams`, the count file `countPath` and the row's count word `row`. */
type RefusalStopBound = Readonly<{ session: string; stateDir: string; claim: { key: string; row: number; repo: string }; seams: Seams; countPath: string; row: string; }>;

/**
 * What the refusal count decides when no pull request and no declaration satisfied the turn: the allowance a refused turn gets. `session` is the stopped
 * session, `stateDir` the state directory, `claim` the row's claim, `seams` the host's answers, `countPath` the count file and `row` the row's count word. The bound makes a hook that cannot be satisfied a reading, never a loop.
 */
function decideRefusalStop({ session, stateDir, claim, seams, countPath, row }: RefusalStopBound): HookResult {
  const refusals = readRefusals(countPath, row);
  if (refusals === null) return { code: 0, say: [`worker:stop-hook: ${countPath} could not be read, so the stop of ${session} is ALLOWED: a refusal that cannot be counted would not be bounded.`] };
  if (refusals >= MAX_REFUSALS) {
    const recorded = recordFailure({ logPath: `${stateDir}/${FAILURE_LEDGER_FILE}`, classKey: STOP_HOOK_BOUND_KIND, ref: `${claim.repo}#${claim.row}`, now: seams.now, report: () => undefined });
    const declared = declareAtBound(session, claim, seams);
    return { code: 0, say: [`worker:stop-hook: ${session} was refused ${refusals} times for ${claim.repo}#${claim.row} and ended its turn on no pull request and no declaration anyway; the stop is ALLOWED${recorded.refused === null ? ` and ${STOP_HOOK_BOUND_KIND} is on the failure ledger` : ` (NOT RECORDED: ${recorded.refused})`}, and ${declared === null ? `the row is declared blocked and routed to ${DEFAULT_ANSWERER}` : `NOT DECLARED (${declared}): the row is not routed by this hook`}.`] };
  }
  const failed = writeRefusals(countPath, { row, refusals: refusals + 1 });
  if (failed !== null) return { code: 0, say: [`worker:stop-hook: ${countPath} could not be written (${failed}), so the stop of ${session} is ALLOWED: a refusal that cannot be counted would not be bounded.`] };
  return { code: 2, say: [refusal(claim.key, claim.row, claim.repo, refusals + 1)] };
}

/** The first line of `err`'s stderr or message, for an allowance that says a read failed. `err` is whatever a seam threw. */
function errText(err: any): string {
  return String(err?.stderr ?? err?.message ?? err).split("\n")[0];
}

/**
 * The allowance a satisfied turn returns, clearing the refusal count for `row` unless the count could not be read or written, in which case that is said and
 * nothing more ("in a row" ends at a satisfied turn; a clear that cannot be written leaves a count that errs toward allowing). `session` is the stopped
 * session, `countPath` the count file and `row` the row's count word.
 */
function satisfiedResult(session: string, countPath: string, row: string): HookResult {
  const before = readRefusals(countPath, row);
  if (before !== null && before > 0) {
    const failed = writeRefusals(countPath, { row, refusals: 0 });
    if (failed !== null) return { code: 0, say: [`worker:stop-hook: the refusal count of ${session} could not be cleared (${failed}).`] };
  }
  return { code: 0, say: [] };
}

/**
 * PURE. The tracker key and row a worker's NAME stands for: `worker-<n>` for the first tracker's row (key `""`) and `worker-<key>-<n>` for a declared tracker's,
 * the grammar `row-claim`'s `claimNames` writes. A key that ends in `-<digits>` cannot be one (a name must parse one way) and an undeclared key names no row.
 * @param session the worker's session name
 * @param trackers the declared trackers
 */
export function claimedRowOf(session: string, trackers: readonly TrackerRef[]): { key: string; row: number; repo: string } | null {
  const found = /^worker-(?:([a-z0-9-]+)-)?([1-9][0-9]*)$/.exec(session);
  if (found === null) return null;
  const key = found[1] ?? "";
  if (key !== "" && /-[0-9]+$/.test(key)) return null;
  const tracker = trackers.find((candidate) => candidate.key === key);
  return tracker === undefined ? null : { key, row: Number(found[2]), repo: tracker.repo };
}

/**
 * The refusals so far for `row`: 0 for no file or another row's (a new claim starts again), `null` for a file that is there and cannot be read.
 * @param path the count file
 * @param row the row's count word
 */
function readRefusals(path: string, row: string): number | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err: any) {
    return err?.code === "ENOENT" ? 0 : null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<Count>;
    const isMalformedRecord = !Number.isInteger(parsed.refusals) || typeof parsed.row !== "string";
    if (typeof parsed.refusals !== "number" || parsed.refusals < 0 || isMalformedRecord) return null;
    return parsed.row === row ? parsed.refusals : 0;
  } catch {
    return null;
  }
}

/**
 * The count is written to a temporary file and renamed over the old one, so a hook reading while another writes sees the previous count and never half of this one.
 * @param path the count file
 * @param count the count to write
 * @returns the reason the count could not be written, or null. A refusal that cannot be counted is never issued.
 */
function writeRefusals(path: string, count: Count): string | null {
  try {
    mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    writeFileSync(`${path}.tmp`, `${JSON.stringify(count)}\n`);
    renameSync(`${path}.tmp`, path);
    return null;
  } catch (err: any) {
    return String(err?.message ?? err).split("\n")[0];
  }
}

/**
 * The wake ledger's text, `""` when it cannot be read: with no delivery on record any declaration counts as fresh, which errs toward allowing.
 * @param path the wake ledger's file
 */
function wakeLedgerText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * The `blocked` declaration the bound makes for the worker, through the path `worker:state blocked` takes: the row is read (refused when it is closed or cannot be
 * read), the answer label and the reason are written by `applyBlocked`, and the declaration is written last. Returns the reason it could not be made, or null.
 * Never throws: a failure is a said allowance, as every other read in this file. The ledger line routes nothing, so the bound makes the blocked declaration itself. It is written last, after the row is read and labelled, so a declaration the row does not carry is never on disk. The row's labels come from the same read as its comments, since whether an earlier block was answered is a label question. A ruling on the earlier block is checked against the reason that block gave, since `applyBlocked` checks the new reason, which no manager has seen; a ruled repeat writes only the declaration.
 * @param session the worker's session
 * @param claim the row's tracker key and number
 * @param claim.key the tracker's key, empty for the first tracker
 * @param claim.row the row's number
 * @param seams the host's answers
 */
function declareAtBound(session: string, claim: { key: string; row: number }, seams: Seams): string | null {
  let labels: string[] = [];
  const look: RowLook = (repo, number) => {
    const fact = ghRowLook(seams.gh)(repo, number);
    labels = fact?.labels ?? [];
    return fact;
  };
  const declaration: Declaration = { session, state: "blocked", at: seams.now, row: claim.row, rowKey: claim.key, to: DEFAULT_ANSWERER };
  try {
    const resolved = resolveBlockedRow(declaration, { trackers: seams.trackers, look, sessionLabel: `${seams.sessionPrefix}${session}` });
    if ("refused" in resolved) return resolved.refused.why;
    const tracker = resolved.declaration.repo as string;
    const answered = answeredBlockOf(resolved.comments, session, labels, seams.answerPrefix);
    const written: Declaration = { ...resolved.declaration, reason: boundReason(answered) };
    if (answered !== null && rulingOn(resolved.comments, { ...written, reason: answered.reason }) !== null) {
      writeDeclaration(`${seams.stateDir}/${WORKER_STATE_DIR}`, written);
      return null;
    }
    const writer = githubTicketAdapter({ run: seams.gh, scope: tracker });
    const applied = applyBlocked(written, { gh: seams.gh, tracker, answerPrefix: seams.answerPrefix, writer, comments: resolved.comments });
    writeDeclaration(`${seams.stateDir}/${WORKER_STATE_DIR}`, applied.declaration);
    return null;
  } catch (err: any) {
    return String(err?.stderr ?? err?.message ?? err).split("\n")[0];
  }
}

/**
 * THE BLOCK THIS SESSION ALREADY DECLARED AND THE ANSWER HAS SINCE CLEARED (class stop-hook-bound, agent-org#1687): the newest `BLOCKED` comment the worker left
 * on the row that owes an answer (`Owed by \`<to>\``), when `answer:<to>` is no longer on the row. Its reason is the FIRST line of that comment, so a long reason is
 * quoted by its first line only. `null` when there is no such comment, when the label is still there (no answer has come), or when the comment's time cannot be
 * read (the bound then says what it always said: it cannot tell which block is newest).
 * @param comments the row's comments
 * @param session the worker's session
 * @param labels the row's labels
 * @param answerPrefix the prefix of the answer labels
 */
export function answeredBlockOf(comments: RowComment[], session: string, labels: string[], answerPrefix: string): { reason: string; to: string } | null {
  const header = `BLOCKED (\`${session}\`, declared with \`worker:state\`): `;
  let newest: { at: number; reason: string; to: string } | null = null;
  for (const comment of comments) {
    const owed = /\n\nOwed by `([^`]+)`; the row carries `/.exec(comment.body);
    const first = comment.body.split("\n")[0];
    if (owed === null || !first.startsWith(header)) continue;
    const at = Date.parse(comment.createdAt);
    if (Number.isNaN(at)) return null;
    if (newest === null || at > newest.at) newest = { at, reason: first.slice(header.length), to: owed[1] };
  }
  if (newest === null || labels.includes(`${answerPrefix}${newest.to}`)) return null;
  return { reason: newest.reason, to: newest.to };
}

/**
 * The reason a refused turn is told, naming BOTH commands: the pull request when the work is pushed, a `blocked` declaration when it cannot go on.
 * @param key the tracker's key, empty for the first tracker
 * @param row the row's number
 * @param repo the tracker's repository
 * @param refusals the number of this refusal
 */
function refusal(key: string, row: number, repo: string, refusals: number): string {
  const word = rowWord(key, row);
  return [
    `STOP REFUSED (${refusals} of ${MAX_REFUSALS}): you hold ${repo}#${row} and it has no open pull request, and you have declared no state since this turn began.`,
    "Nobody is at this terminal: a turn that ends on a question or an offer ends on no one, and the gate has nothing to read until the row says what you are waiting for.",
    "Do ONE of these, then end the turn:",
    `  - the work is pushed:        atomaut pr:open   (opens the pull request; then \`atomaut worker:state waiting-ci <pr>\`)`,
    `  - you cannot go on:          atomaut worker:state blocked ${word} <reason>   (puts the answer label on the row, so the gate routes the question)`,
    "  - the work is not finished:  finish it; a decision that is yours is made and recorded on the row, never asked at the prompt.",
  ].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  let stdin = "";
  try {
    stdin = readFileSync(0, "utf8");
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // no stdin at all reads as an empty payload, which `parsePayload` names
  }
  main(stdin).then(({ code, say }) => {
    if (say.length > 0) process.stderr.write(`${say.join("\n")}\n`);
    process.exit(code);
  }, (err) => {
    process.stderr.write(`worker:stop-hook failed: ${String(err?.message ?? err)}\n`);
    process.exit(0);
  });
}
