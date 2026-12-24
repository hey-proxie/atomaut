/**
 * The failure signatures of a red check, the groups of open pull requests that share one failure outside their own diff, and the hold each group's orders take.
 */
import { attempt } from "../lib/attempt.ts";
import { ERROR_LINE, LOG_TIMESTAMP, NOT_THE_FAILURE, withoutColour } from "../ci/ci-log-lines.ts";
import { rows } from "../plugins/rows.ts";

export type Run = (args: string[]) => string;
/** One red Actions check of an open pull request, as the rollup carries it. */
export type RedCheck = { name: string; detailsUrl: string; completedAt?: string };
/** An open pull request with red checks: `ref` is the order's own subject (`pr-7`, `pr-agent-org#7`), `repo` is `owner/name`. */
export type RedPr = { ref: string; repo: string; number: number; checks: RedCheck[]; headBehind?: boolean };
/** `file` is the source file the failure names (`null` when the log names none): it decides whether a match is outside the PR's diff, so it is part of the key unless the step is setup. */
export type FailureSignature = { check: string; step: string; line: string; file: string | null };
/** `prs` are the orders' subjects; `noted` the same pull requests as `owner/name#n`, which is how an incident row names them. */
export type SharedGroup = { key: string; signature: FailureSignature; prs: string[]; noted: string[] };
export type HeldOrder = { subject: string; session: string; key: string };
export type ReleasedOrder = { subject: string; session: string; key: string; why: "closed" | "unrecorded"; line: string };
/**
 * What the rows say about a group: hold it (no row yet, or an open row), or release it because its row was closed or could not be filed (a hold with no row behind it is
 * exactly the hold #5098 forbids).
 */
export type Standing = { hold: true } | { hold: false; why: ReleasedOrder["why"]; row?: number };
export type OrderLike = { cause?: string; subject?: string; session?: string; discriminator?: string; prompt?: string };
type KeyedCauses = { keyed: Map<string, { signature: FailureSignature; prs: Set<string> }>; unshared: Set<string> };
type HoldState = { groupOf: Map<string, SharedGroup>; standingFor: (group: SharedGroup) => Standing; held: HeldOrder[]; freed: ReleasedOrder[] };

export const MAX_LINE_CHARS = 160;
const MAX_SIGNATURE_READS = 12;
/** The runner's own steps: a failure here is never the PR's diff, so ONE PR in one is enough. */
export const RUNNER_SETUP_STEP = /^(set up job|initialize containers|complete job|checkout|run actions\/checkout)/i;
/** Plus the steps that fetch what the PR did not write (the atomaut tool install, #4988): two PRs failing one of these the same way share it. */
const SETUP_STEP = /^(set up|setup|install|initialize containers|complete job|post |checkout|run actions\/|download|restore|cache)/i;
/** The roll-up job reports OTHER jobs' results, so its failure is every failure's echo: it names no cause (#5098). By name, by step, and by the line its script prints. */
const AGGREGATOR_CHECK = /(^|[\s/])gate$/i;
const AGGREGATOR_STEP = /^every job (?:that )?ran\b/i;
const AGGREGATOR_LINE = /##\[group\]Run for result in|\ba job reported\b|\breported '[^']*', not success/;
/** What a test runner prints for the test that failed, which names the file: rstest/vitest `FAIL file > name`, TAP `not ok`. */
const TEST_FAILURE = /^(?:##\[error\]|FAIL\b|not ok\b)/;
const FILE_WINDOW_LINES = 30;
const SOURCE_FILE = /((?:[\w@.-]+\/)*[\w@.-]+\.(?:tsx?|mts|cts|jsx?|mjs|cjs|py|rb|go|rs|sh|ya?ml|json))\b/;
const CHANGED_FILES_PAGE = 100;
const SIGNATURE_NOISE: readonly [RegExp, string][] = [
  [/\d{4}-\d\d-\d\dT[\d:.]+Z\s*/g, ""], [/##\[error\]/g, ""], [/\b[0-9a-f]{7,40}\b/g, "<sha>"], [/\/home\/runner\/work\/\S*/g, "<path>"], [/\d+/g, "#"],
];
const RELEASE_REASON: Readonly<Record<ReleasedOrder["why"], string>> = {
  closed: "its incident row was closed",
  unrecorded: "its incident row could not be filed",
};

/**
 * HOLD, DO NOT WAKE: the settled-red `pr-checks-failing` orders of a shared failure are withheld and everything else goes out unchanged. `refused` are the PRs whose refresh was refused,
 * which are never held again. `standing` is what the incident rows say about a group (absent: hold it); a RELEASED group's orders go out carrying the failing job's own line (#5098).
 * Pure given `run`.
 * @param orders the orders the tick would send
 * @param args the pull requests, the gh reader, the refused ones and the standing of each group
 * @param args.prs the red open pull requests
 * @param args.run the gh reader
 * @param args.refused the pull requests whose refresh was refused
 * @param args.standing what the incident rows say about a group
 */
export function holdSharedFailures<Order extends OrderLike>(
  orders: readonly Order[], { prs, run, refused = [], standing = () => ({ hold: true }) }: { prs: readonly RedPr[]; run: Run; refused?: readonly string[]; standing?: (group: SharedGroup) => Standing },
): { orders: Order[]; held: HeldOrder[]; released: ReleasedOrder[]; groups: SharedGroup[] } {
  const { groups, groupOf } = groupsOfOrders(orders, { prs, run, refused });
  const state: HoldState = { groupOf, standingFor: memoStanding(standing), held: [], freed: [] };
  const kept = orders.flatMap((order) => keptOrder(order, state));
  return { orders: kept, held: state.held, released: state.freed, groups };
}

function groupsOfOrders(orders: readonly OrderLike[], { prs, run, refused }: { prs: readonly RedPr[]; run: Run; refused: readonly string[] }): { groups: SharedGroup[]; groupOf: Map<string, SharedGroup> } {
  const ordered = new Set(orders.filter(isHoldable).map((o) => o.subject));
  const open = candidates(prs.filter((pr) => ordered.has(pr.ref)));
  const released = new Set(prs.filter((pr) => refused.includes(notedAs(pr))).map((pr) => pr.ref));
  const groups = sharedFailureGroups(open, (check) => readSignature(check, run), changedOfMemo(run));
  const groupOf = new Map(groups.flatMap((g) => g.prs.filter((ref) => !released.has(ref)).map((ref) => [ref, g] as const)));
  return { groups, groupOf };
}

function isHoldable(order: OrderLike): boolean {
  return order.cause === "pr-checks-failing" && order.discriminator !== "hung-check" && order.discriminator !== "ejected";
}

/**
 * THE GROUPS OF THE TICK. A check name red on two or more of `prs` is read (one job each, at most {@link MAX_SIGNATURE_READS}); a group is the PRs whose signature key is equal and which
 * number two or more, or one PR whose failing step is the runner's own setup. A PR is in a group only when EVERY one of its red checks is (a second, own failure sends its order).
 *
 * #5098: THE FAILURE MUST BE OUTSIDE THE DIFF. A setup step is. Any other step is shared only when its signature names a file, `changedOf` could read every PR's changed files, and
 * none of them touches that file; a PR that does is left out, so a group of one is no group. The roll-up check is not one of a PR's red checks at all.
 * @param prs the red open pull requests
 * @param read the failure signature of one red check, or `null`
 * @param changedOf the files a pull request changes, or `null` when unknown
 */
export function sharedFailureGroups(
  prs: readonly RedPr[], read: (check: RedCheck) => FailureSignature | null, changedOf: (pr: RedPr) => readonly string[] | null = () => null,
): SharedGroup[] {
  const { keyed, unshared } = readCauses(prs, read);
  const changedAt = changedAtOf(prs, changedOf);
  const shared = [...keyed.entries()].map(([key, g]) => ({ key, signature: g.signature, refs: outsideDiff(g.signature, g.prs, changedAt) }))
    .filter((g) => g.refs.length >= 2 || (g.refs.length === 1 && RUNNER_SETUP_STEP.test(g.signature.step)));
  return wholeGroups(shared, prs, unshared);
}

export const notedAs = (pr: Pick<RedPr, "repo" | "number">): string => `${pr.repo}#${pr.number}`;

/** Filter-cheap: only a PR with a red check name that is red on two PRs is worth a log read (whether ALL its red checks are shared is decided after). A lone red PR costs no read, so a lone setup failure is today's order. The roll-up is no check.
 * @param prs the red pull requests
 */
const candidates = (prs: readonly RedPr[]): RedPr[] => {
  const seen = new Map<string, number>();
  for (const pr of prs) for (const name of new Set(causes(pr).map((c) => c.name))) seen.set(name, (seen.get(name) ?? 0) + 1);
  return prs.filter((pr) => causes(pr).some((c) => (seen.get(c.name) ?? 0) >= 2));
};

function changedOfMemo(run: Run): (pr: RedPr) => string[] | null {
  const changed = new Map<string, string[] | null>();
  return (pr) => {
    if (!changed.has(pr.ref)) changed.set(pr.ref, changedFiles(pr, run));
    return changed.get(pr.ref) ?? null;
  };
}

/**
 * The files a pull request changes, or `null` when the read was refused or the page is full (a truncated list proves nothing about a file it does not show).
 * @param pr the red pull request
 * @param run the gh reader
 */
function changedFiles(pr: RedPr, run: Run): string[] | null {
  const read = attempt(() => rows().changedFilesPageOf({ repo: pr.repo, number: pr.number, perPage: CHANGED_FILES_PAGE, run }));
  return read.ok && read.value !== null && read.value.length < CHANGED_FILES_PAGE ? read.value : null;
}

function changedAtOf(prs: readonly RedPr[], changedOf: (pr: RedPr) => readonly string[] | null): (ref: string) => readonly string[] | null {
  const byRef = new Map(prs.map((pr) => [pr.ref, pr]));
  return (ref) => {
    const pr = byRef.get(ref);
    return pr === undefined ? null : changedOf(pr);
  };
}

function readCauses(prs: readonly RedPr[], read: (check: RedCheck) => FailureSignature | null): KeyedCauses {
  const out: KeyedCauses = { keyed: new Map(), unshared: new Set() };
  let reads = 0;
  for (const pr of prs) {
    causes(pr).forEach((check) => {
      const signature = reads < MAX_SIGNATURE_READS ? (reads++, read(check)) : null;
      if (signature === null) out.unshared.add(pr.ref);
      else addToGroup(out.keyed, pr.ref, signature);
    });
  }
  return out;
}

function addToGroup(keyed: KeyedCauses["keyed"], ref: string, signature: FailureSignature): void {
  const key = signatureKey(signature);
  const group = keyed.get(key) ?? { signature, prs: new Set<string>() };
  group.prs.add(ref);
  keyed.set(key, group);
}

function outsideDiff(signature: FailureSignature, refs: Set<string>, changedAt: (ref: string) => readonly string[] | null): string[] {
  return [...refs].filter((ref) => {
    if (isSetup(signature)) return true;
    const changed = signature.file === null ? null : changedAt(ref);
    return signature.file !== null && changed !== null && !touchesDiff(signature.file, changed);
  });
}

/**
 * Does this failing file belong to what the PR changed: the file itself, or the source/test beside it (`foo.ts` and `foo.test.ts` cover each other)?
 * @param file the failing file
 * @param changed the files the pull request changes
 */
export function touchesDiff(file: string, changed: readonly string[]): boolean {
  const bare = (path: string) => path.replace(/\.(?:test|spec)(?=\.[^./]+$)/, "");
  const same = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
  return changed.some((path) => same(bare(path), bare(file)));
}

function wholeGroups(shared: readonly { key: string; signature: FailureSignature; refs: string[] }[], prs: readonly RedPr[], unshared: Set<string>): SharedGroup[] {
  const sharedRefs = new Map<string, number>();
  for (const g of shared) for (const ref of g.refs) sharedRefs.set(ref, (sharedRefs.get(ref) ?? 0) + 1);
  const redCount = new Map(prs.map((pr) => [pr.ref, causes(pr).length]));
  const whole = (ref: string) => !unshared.has(ref) && (sharedRefs.get(ref) ?? 0) === redCount.get(ref);
  const noted = new Map(prs.map((pr) => [pr.ref, notedAs(pr)]));
  return shared.map((g) => ({ key: g.key, signature: g.signature, prs: g.refs.filter(whole) })).filter((g) => g.prs.length > 0)
    .map((g) => ({ ...g, noted: g.prs.map((ref) => noted.get(ref)!) }));
}

function memoStanding(standing: (group: SharedGroup) => Standing): (group: SharedGroup) => Standing {
  const standings = new Map<string, Standing>();
  return (group) => {
    const known = standings.get(group.key);
    if (known !== undefined) return known;
    const said = standing(group);
    standings.set(group.key, said);
    return said;
  };
}

function keptOrder<Order extends OrderLike>(order: Order, state: HoldState): Order[] {
  const group = order.cause === "pr-checks-failing" ? state.groupOf.get(String(order.subject)) : undefined;
  if (group === undefined) return [order];
  const verdict = state.standingFor(group);
  if (verdict.hold) {
    state.held.push({ subject: String(order.subject), session: String(order.session), key: group.key });
    return [];
  }
  state.freed.push({ subject: String(order.subject), session: String(order.session), key: group.key, why: verdict.why, line: group.signature.line });
  return [{ ...order, prompt: `${order.prompt === undefined ? "" : `${order.prompt}\n\n`}${releasedWords(group, verdict)}` }];
}

const releasedWords = (group: SharedGroup, standing: Extract<Standing, { hold: false }>): string =>
  `SHARED-FAILURE HOLD RELEASED (${standing.row === undefined ? "" : `#${standing.row}: `}${RELEASE_REASON[standing.why]}): this red is NOT being held for an incident, so it is yours to read. `
  + `The failing job \`${group.signature.check}\`, step \`${group.signature.step}\`, says: ${group.signature.line}`;

/**
 * The failing step and the failing line of one job, or `null` when either read was refused, the job has no failed step, or it is a ROLL-UP (it reports other jobs, so it has no
 * failure of its own). Normalised, so two runs compare equal.
 * @param check the red check
 * @param run the gh reader
 */
export function readSignature(check: RedCheck, run: Run): FailureSignature | null {
  const job = rows().jobOfCheckUrl(check.detailsUrl);
  if (job === null || isAggregator(check)) return null;
  const read = attempt(() => signatureOfJob(check, job, run));
  return read.ok ? read.value : null;
}

function signatureOfJob(check: RedCheck, job: { repo: string; jobId: string }, run: Run): FailureSignature | null {
  const failedStep = rows().jobFailedStepOf({ ...job, run });
  if (failedStep === null || AGGREGATOR_STEP.test(failedStep)) return null;
  const lines = withoutColour(rows().jobLogTextOf({ ...job, run })).split("\n");
  const at = failureLine(lines);
  if (at < 0 || AGGREGATOR_LINE.test(lines[at])) return null;
  return { check: check.name, step: failedStep, line: normalise(lines[at]), file: failingFile(lines, at) };
}

/**
 * The log line that IS the failure: a test runner's or an `##[error]` line first, else the first error-looking line that is not a warning or an echoed command (#5098).
 * @param lines the job's log lines
 */
function failureLine(lines: readonly string[]): number {
  const text = (line: string) => line.replace(LOG_TIMESTAMP, "").trim();
  const plausible = lines.map((line, at) => [at, text(line)] as const).filter(([, line]) => ERROR_LINE.test(line) && !NOT_THE_FAILURE.test(line));
  const named = plausible.find(([, line]) => TEST_FAILURE.test(line)) ?? plausible[0];
  return named?.[0] ?? lines.findIndex((line) => ERROR_LINE.test(line));
}

/**
 * The first source file named from the failing line on, as the repository writes it (the runner's checkout prefix and any `:line:col` removed); `null` when none is named.
 * @param lines the job's log lines
 * @param from the index of the failing line
 */
function failingFile(lines: readonly string[], from: number): string | null {
  for (const line of lines.slice(from, from + FILE_WINDOW_LINES)) {
    const found = namedFileOf(line);
    if (found !== undefined) return found;
  }
  return null;
}

function namedFileOf(line: string): string | undefined {
  const found = SOURCE_FILE.exec(line.replace(LOG_TIMESTAMP, ""))?.[1];
  if (found === undefined || found.includes("node_modules/")) return undefined;
  return found.replace(/^.*?\/work\/[^/]+\/[^/]+\//, "").replace(/^\.\//, "");
}

const normalise = (line: string): string => SIGNATURE_NOISE.reduce((text, [pattern, to]) => text.replace(pattern, to), withoutColour(line)).trim().slice(0, MAX_LINE_CHARS);
const isSetup = (signature: FailureSignature): boolean => SETUP_STEP.test(signature.step);
/**
 * The key two failures share when they are the same failure. A setup step's file is incidental (a path in an npm error), so only another step's file is part of it.
 * @param signature the failure's signature
 */
const signatureKey = (signature: FailureSignature): string =>
  `${signature.check} | ${signature.step} | ${signature.line}${isSetup(signature) || signature.file === null ? "" : ` | ${signature.file}`}`;
const isAggregator = (check: Pick<RedCheck, "name">): boolean => AGGREGATOR_CHECK.test(check.name);
/**
 * The checks that can name a cause: the roll-up is left out.
 * @param pr the red pull request
 */
const causes = (pr: RedPr): RedCheck[] => pr.checks.filter((check) => !isAggregator(check));
