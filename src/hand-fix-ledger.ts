#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: count the hand fixes on `main` -- changes the org should have made itself and a human-side session made
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { lastRun, markRun, recordFailures, type FailureEvent } from "./failure-ledger.ts";
import { DEPENDENCY_BOT_LOGIN } from "./dependency-bot-login.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { HOME_CHECKOUT } from "./project-config.ts";
import { REPO } from "./project-identity.ts";
import { ORG_LOGINS } from "./messaging/sources/readers.ts";
import { rows } from "./plugins/rows.ts";

const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 14;

/**
 * THE MOST A WINDOW MAY LEAVE UNREAD BEFORE ITS COUNT IS NOT A READING (#3096). An unread change is neither counted nor
 * clean, so the true count lies between `count` and `count + unread`: at this share of everything examined, the unread
 * part alone can move the number by a tenth of the population, which is more than the day-to-day movement the report
 * compares it with. Above it the count is a figure for whatever happened to resolve, and it is `unknown`.
 * It is a judgment between two measured readings that a sound bound must separate: 18 of 650 (2.8%, the host's read at
 * 2026-10-03T00:02Z) and 280 of 305 (91.8%, the retrospective that ran at the same `now`, which printed `25` anyway).
 */
export const UNREAD_SHARE_BOUND = 0.1;

/**
 * The org's own accounts and the three GitHub Apps, by login, in every spelling a reader of GitHub produces. NOT read off `gh-identity.ts`: that module
 * answers which account THE CURRENT PROCESS acts as and deliberately names none, and a ledger over history needs the names of accounts that are not the
 * current one. The list is `readers.ts`'s (the one list, agent-org#797): it is a leaf and this file is not, so it is imported and not restated. A renamed
 * account reads as a human until that list moves, which RAISES the count, so the failure is loud and not a silent zero.
 */
export { ORG_LOGINS };

/**
 * Automation and agent commit identities that are not a person: the merge queue's committer, the Actions bot, and
 * `claude`, the account GitHub resolves `noreply@anthropic.com` to -- the identity a worker session's own commits carry.
 * Measured on the first run (2026-10-01): 16 of 226 derived hits were `claude`, every one inside an org-authored PR.
 * Counting these would make the ledger a measure of how often CI and the workers run.
 *
 * A dependency bot is automation too and is NOT in this list: `classifyLogin` reads it from `DEPENDENCY_BOT_LOGIN`, the one
 * definition of its spellings (`app/dependabot` as `gh pr list` writes the PR author, `dependabot[bot]` as the commits API writes a
 * commit's, #4624), so a second hand-typed list cannot drift from it (#560). Left out, 23 of the 30 `hand-reroute` refs measured on
 * 2026-10-09 were Dependabot bumps, which made a population that is not a repeat read as one (a11ign#4623).
 */
export const AUTOMATION_LOGINS = Object.freeze(["a11ign-ci", "github-actions[bot]", "claude"]);

/**
 * Logins that name NOBODY: GitHub's own committer for a change made in its web UI (a suggested-change commit, the
 * Update branch button). Who clicked is not in the author field, so it is `unknown`, not `human` and not clean.
 */
const UNATTRIBUTABLE_LOGINS = Object.freeze(["web-flow"]);

/** What a human-side change can be WITHOUT being a hand fix, each ruled out by the row ("not in this row"). */
export const NOT_A_HAND_FIX = Object.freeze(["decision", "credential", "publish"]);

const HAND_FIX_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Hand-fix:(?:\*\*|__)?\s*(.*)$/i;
const NOT_A_HAND_FIX_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Not-a-hand-fix:(?:\*\*|__)?\s*(.*)$/i;
/** `<what the org should have done> — <which gate or brief would have done it>`: an EM DASH, and both halves. */
const HAND_FIX_SHAPE = /^(\S.*?)\s+—\s+(\S.*)$/;
/** `<decision|credential|publish> — <reason>`. */
const NOT_A_HAND_FIX_SHAPE = new RegExp(`^(${NOT_A_HAND_FIX.join("|")})\\s+—\\s+(\\S.*)$`);

/** The one-line spelling both refusals print, so an author learns the format from the first refusal. */
export const HAND_FIX_FORMAT = "Hand-fix: <what the org should have done> — <which gate or brief would have done it>";
export const NOT_A_HAND_FIX_FORMAT = `Not-a-hand-fix: <${NOT_A_HAND_FIX.join("|")}> — <reason>`;

/**
 * The refusal `pr-open.ts` prints for a malformed declaration, or null when the body has none.
 * @param body the pull request's body
 */
export function declarationRefusal(body: string): string | null {
  const { malformed } = declarationsIn(body);
  if (malformed.length === 0) return null;
  return `pr-open: REFUSED -- ${malformed.length} hand-fix declaration(s) miss the format (an em dash and both halves `
    + `are required; a hyphen does not clear it), so the ledger would silently not count them:\n`
    + malformed.map((line) => `  IGNORED: ${line}`).join("\n")
    + `\nThe formats:\n  ${HAND_FIX_FORMAT}\n  ${NOT_A_HAND_FIX_FORMAT}\nNothing was sent to GitHub (#2939).`;
}

/**
 * Every `Hand-fix:` and `Not-a-hand-fix:` line in a body. `malformed` keeps the lines that NAME a declaration and miss its shape (a hyphen, one half missing), so a refusal can quote them and a count never silently drops one.
 * @param body the pull request's body, or null when it has none
 */
export function declarationsIn(body: string | null | undefined): {
    handFixes: { did: string; gate: string; }[]; notHandFixes: { kind: string; reason: string; }[];
    malformed: string[];
} {
  const handFixes: { did: string; gate: string; }[] = [];
  const notHandFixes: { kind: string; reason: string; }[] = [];
  const malformed: string[] = [];
  for (const line of String(body ?? "").split(/\r\n|\r|\n/)) {
    const hand = HAND_FIX_LINE.exec(line);
    const not = NOT_A_HAND_FIX_LINE.exec(line);
    const shape = hand ? HAND_FIX_SHAPE.exec(hand[1].trim()) : not ? NOT_A_HAND_FIX_SHAPE.exec(not[1].trim()) : null;
    if (!hand && !not) continue;
    if (!shape) malformed.push(line.trim());
    else if (hand) handFixes.push({ did: shape[1].trim(), gate: shape[2].trim() });
    else notHandFixes.push({ kind: shape[1], reason: shape[2].trim() });
  }
  return { handFixes, notHandFixes, malformed };
}

/**
 * one unit of work that reached `main`: a pull request with the commits it carried, or a commit nothing groups.
 */
export type Change = { key: string; number: number | null; title: string; at: string; author: string | null; actors: (string | null)[]; body: string | null };

export type LedgerEntry = { key: string; number: number | null; title: string; at: string; humanAuthored: boolean; via: "derived" | "declared" | "both"; humans: string[]; declared: { did: string, gate: string }[] };


export type Run = (args: string[]) => string;

/**
 * `git` run IN `cwd`, which the caller must name (#3363). The tick's working directory is the TOOL's checkout, so a `git` with no `cwd` answered about `a11ign/agent-org` while `gh` answered about the project: two repositories, one count, and a refusal on every tick.
 */
const gitIn = (cwd: string): Run => (args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: sandboxGitEnv() });
/**
 * The code host's own runner, with the buffer a window of `main`'s commits needs: what the operations below are run on.
 * @param args the arguments of one code host call
 */
const hostRun: Run = (args) => rows().runnerWith({ maxBuffer: 256 * 1024 * 1024 })(args);

/** Pages of 100 merged pull requests read for the ledger's window: 5,000, the limit the search was given. */
const MERGED_WINDOW_PAGES = 50;

const MERGE_SUBJECT = /^Merge pull request #(\d+)\b/;
const SQUASH_SUBJECT = /\(#(\d+)\)\s*$/;

/** The hand-fix read is a git walk and a page of `gh` calls, so the tick makes it at most this often. */
export const HAND_REROUTE_READ_EVERY_MS = DAY_MS;

/**
 * Record the hand fixes of the window into the failure ledger, at most once per `HAND_REROUTE_READ_EVERY_MS` (`markerPath` holds when it last ran, and is written even when the read was refused, so a refusal is not retried on every tick).
 * NEVER THROWS INTO THE TICK: a refused read or write is reported through `report`.
 * @param options what the recorder reads and writes
 * @param options.logPath the failure ledger's file
 * @param options.markerPath the file that holds when the read last ran
 * @param options.now the time of this tick, epoch ms
 * @param options.read reads the changes of a time range
 * @param options.report receives each refusal
 * @returns how many events were appended
 */
export function recordHandReroutes({ logPath, markerPath, now, read = gatherChanges(), report = (line) => process.stderr.write(`${line}\n`) }: { logPath: string; markerPath: string; now: number; read?: ReturnType<typeof gatherChanges>; report?: (line: string) => void; }): number {
  try {
    if (now - lastRun(markerPath) < HAND_REROUTE_READ_EVERY_MS) return 0;
    markRun(markerPath, now);
    const reading = readLedger({ read, now: new Date(now) });
    if (reading.status !== "read") report(`failure-ledger: hand fixes not read (${reading.why})`);
    return recordFailures({ logPath, events: handRerouteEvents(reading), now, report }).appended;
  } catch (cause) {
    report(`failure-ledger: hand-reroute recorder failed: ${String((cause as Error)?.message ?? cause).split("\n")[0]}`);
    return 0;
  }
}

/**
 * THE READING: this window's count and the window before it, or `unknown` with the reason when the read was refused.
 * `read` is the seam -- a function from a time range to the changes in it -- so a refusal is a thrown error here, and reaches the report as "unknown", never as a zero. Both windows must read: the trend compares them, so a count beside a previous one that cannot be read is no comparison.
 * @param options what the read is made with
 * @param options.read the seam: a function from a time range to the changes in it
 * @param options.now the time of this reading
 * @param options.days the length of each window, in days
 * @param options.lists the logins that differ from the defaults, if any
 * @param options.lists.org the org's own logins
 * @param options.lists.automation the automation logins
 */
export function readLedger({ read, now = new Date(), days = WINDOW_DAYS, lists }: {
        read: (range: { from: Date; to: Date; }) => Change[]; now?: Date; days?: number;
        lists?: { org?: readonly string[]; automation?: readonly string[]; };
    }) {
  const to = now;
  const mid = new Date(now.getTime() - days * DAY_MS);
  const from = new Date(mid.getTime() - days * DAY_MS);
  let changes: Change[];
  try {
    changes = read({ from, to });
  } catch (cause) {
    return { status: ("unknown" as const), count: null, previous: null, trend: ("unknown" as const),
      why: String((cause as Error).message ?? cause).split("\n")[0], days, current: null };
  }
  const current = buildLedger(inWindow(changes, { from: mid, to }), lists);
  const before = buildLedger(inWindow(changes, { from, to: mid }), lists);
  const untrusted = unreadRefusal(current, "current") ?? unreadRefusal(before, "previous");
  if (untrusted !== null) {
    return { status: ("unknown" as const), count: null, previous: null, trend: ("unknown" as const),
      why: untrusted, days, current: null };
  }
  return { status: ("read" as const), count: current.count, previous: before.count,
    trend: trendOf(before.count, current.count), why: null, days, current };
}

/**
 * Keep the changes that reached `main` in `[from, to)`.
 * @param changes the changes to pick from
 * @param options the window to keep them in
 * @param options.from the window's start, inclusive
 * @param options.to the window's end, exclusive
 */
export function inWindow(changes: Change[], { from, to }: { from: Date; to: Date; }): Change[] {
  return changes.filter((c) => new Date(c.at) >= from && new Date(c.at) < to);
}

/**
 * @param previous the earlier window's count, or null
 * @param current the later window's count, or null
 */
export function trendOf(previous: number | null, current: number | null): "falling" | "flat" | "rising" | "unknown" {
  if (previous === null || current === null) return "unknown";
  return current < previous ? "falling" : current > previous ? "rising" : "flat";
}

/**
 * THE COUNT over a set of changes. A change is counted once, keyed by `key`, whatever carried it in.
 * @param changes the list of Change
 * @param [lists]
 * @param lists.org the readonly list of string
 * @param lists.automation the readonly list of string
 */
export function buildLedger(changes: Change[], lists?: { org?: readonly string[]; automation?: readonly string[]; }) {
  const counted: Map<string, LedgerEntry> = new Map();
  const excluded: { key: string; kind: string; reason: string; }[] = [];
  const unread: { key: string; why: string; }[] = [];
  for (const change of changes) {
    const judged = judgeChange(change, lists);
    if (judged.verdict === "counted") counted.set(judged.entry.key, judged.entry);
    else if (judged.verdict === "excluded") excluded.push(judged);
    else if (judged.verdict === "unread") unread.push(judged);
  }
  const entries = [...counted.values()];
  const via = (kind: string) => entries.filter((e) => e.via === kind).length;
  const latest = entries.map((e) => e.at).sort().at(-1) ?? null;
  return { count: entries.length, derived: via("derived"), declared: via("declared"), both: via("both"),
    humanAuthored: entries.filter((e) => e.humanAuthored).length, latest, entries, excluded, unread,
    examined: changes.length };
}

/**
 * ONE CHANGE, AS THE LEDGER SEES IT: counted (and by which mechanism), excluded (and why), unread, or clean. A change is counted by its human-side actors or its `Hand-fix:` line, because one reading is a guess: the author field cannot see a fix made through an org account, since a session acting as that account is, to GitHub, the org. A change whose actors GitHub resolves to no account is unread, never counted and never clean.
 * @param change the change value
 * @param [lists]
 * @param lists.org the readonly list of string
 * @param lists.automation the readonly list of string
 */
export function judgeChange(change: Change, lists?: { org?: readonly string[]; automation?: readonly string[]; }): { verdict: "counted"; entry: LedgerEntry; } | { verdict: "excluded"; key: string; kind: string; reason: string; } |
{ verdict: "unread"; key: string; why: string; } | { verdict: "clean"; } {
  const humans = [...new Set(change.actors.filter((a) => classifyLogin(a, lists) === "human"))].map(String);
  const { handFixes, notHandFixes } = declarationsIn(change.body);
  if (humans.length > 0 && handFixes.length === 0 && notHandFixes.length > 0) {
    const [first] = notHandFixes;
    return { verdict: "excluded", key: change.key, kind: first.kind, reason: first.reason };
  }
  if (humans.length > 0 || handFixes.length > 0) {
    const via = humans.length > 0 ? (handFixes.length > 0 ? "both" : "derived") : "declared";
    return { verdict: "counted", entry: { key: change.key, number: change.number, title: change.title, at: change.at,
      humanAuthored: classifyLogin(change.author, lists) === "human", via, humans, declared: handFixes } };
  }
  if (change.actors.some((a) => classifyLogin(a, lists) === "unknown") || change.actors.length === 0) {
    return { verdict: "unread", key: change.key, why: "a commit of this change has an author GitHub resolves to no account (an unlinked email, or `web-flow`)" };
  }
  return { verdict: "clean" };
}

/**
 * Whose is a login: the org's, automation, a human-side account, or unknown (GitHub resolved the commit to no account).
 * Unknown is a FOURTH state and shares a value with none of the others.
 * @param login the string or literal
 * @param [lists]
 * @param lists.org the readonly list of string
 * @param lists.automation the readonly list of string
 */
export function classifyLogin(login: string | null | undefined, { org = ORG_LOGINS, automation = AUTOMATION_LOGINS }: { org?: readonly string[]; automation?: readonly string[]; } = {}): "org" | "automation" | "human" | "unknown" {
  if (!login || UNATTRIBUTABLE_LOGINS.includes(login)) return "unknown";
  if (org.includes(login)) return "org";
  if (automation.includes(login) || DEPENDENCY_BOT_LOGIN.test(login)) return "automation";
  return "human";
}

/**
 * The refusal for a window that left too much unread, or null when its count can be stood behind.
 * @param ledger the ledger of one window, from `buildLedger`
 * @param which the window, named so the report says which one
 */
function unreadRefusal(ledger: ReturnType<typeof buildLedger>, which: string): string | null {
  if (ledger.unread.length <= UNREAD_SHARE_BOUND * ledger.examined) return null;
  const share = (100 * ledger.unread.length / ledger.examined).toFixed(1);
  return `${ledger.unread.length} of ${ledger.examined} changes (${share}%) in the ${which} window are UNREAD (an author resolves `
    + `to no account), above the ${100 * UNREAD_SHARE_BOUND}% bound, so no count is printed`;
}

/**
 * `hand-reroute` events (#4450): one per counted hand fix, REFED BY THE CHANGE and DATED BY IT, so a change read on two days is one event.
 * @param reading `unknown` gives none: an unread window is not a quiet one
 */
export function handRerouteEvents(reading: ReturnType<typeof readLedger>): FailureEvent[] {
  return (reading.current?.entries ?? []).map((entry) => ({ classKey: "hand-reroute", ref: entry.key, at: Date.parse(entry.at) })).filter((event) => !Number.isNaN(event.at));
}

/**
 * THE READ over git and GitHub: one Change per merged pull request (its author, when GitHub reads one, plus every non-merge commit it
 * carried; a null author is silence, not an actor, #1672) and one per commit that no merge groups. The commits a merge carries are `<first parent>..<second parent>`, read
 * locally; their LOGINS come from the commits API.
 * `git` runs in `checkout`, the PROJECT's (`HOME_CHECKOUT`), whatever directory the process works in (#3363).
 * A merger arms a pull request but does not author its fix, so the actors are its author and the commits' own logins, never the merger.
 * @param [seams]
 * @param seams.checkout `git` runs in `checkout`, the PROJECT's (`HOME_CHECKOUT`), whatever directory the process works in (#3363).
 * @param seams.git `git` runs in `checkout`, the PROJECT's (`HOME_CHECKOUT`), whatever directory the process works in (#3363).
 * @param seams.repo the repository whose `main` is read
 * @param seams.base the ref whose first-parent line is read
 */
export function gatherChanges({ checkout = HOME_CHECKOUT, git = gitIn(checkout), repo = REPO, base = "origin/main" }: { checkout?: string; git?: Run; repo?: string; base?: string; } = {}): (range: { from: Date; to: Date; }) => Change[] {
  return ({ from }) => {
    assertBaseIsLive({ git, repo, base });
    const prs = mergedPullRequests(repo, from);
    const logins = loginsBySha(repo, from);
    const changes: Map<string, Change> = new Map();
    for (const commit of firstParentLine(git, base, from)) {
      const number = pullRequestNumber(commit);
      const pr = number === null ? undefined : prs.get(number);
      const key = number === null ? `commit:${commit.sha}` : `pr:${number}`;
      const change = changes.get(key) ?? { key, number, title: pr?.title ?? commit.subject, at: commit.at,
        author: pr ? pr.author : null, actors: pr?.author ? [pr.author] : [], body: pr ? pr.body : null };
      for (const sha of carriedShas(git, commit)) change.actors.push(logins.get(sha) ?? null);
      changes.set(key, change);
    }
    return [...changes.values()];
  };
}

/**
 * Every commit on `main`'s first-parent line since `since`, with its parents, so a merge is told from a commit.
 * @param git runs a `git` command in the checkout
 * @param base the ref whose first-parent line is read
 * @param since the earliest commit time to read
 */
function firstParentLine(git: Run, base: string, since: Date): { sha: string; parents: string[]; subject: string; at: string; }[] {
  const raw = git(["log", base, "--first-parent", `--since=${since.toISOString()}`, "--format=%H%x09%P%x09%cI%x09%s"]);
  return raw.split("\n").filter(Boolean).map((row) => {
    const [sha, parents, at, ...subject] = row.split("\t");
    return { sha, parents: parents.split(" ").filter(Boolean), at, subject: subject.join("\t") };
  });
}

/**
 * sha -> GitHub login for every commit on `main` since `since`; an unmatched email gives an EMPTY login, kept as null. The login comes from GitHub's commits API, because the git author name and email are the committer's local config and can name a bot for a session's own work.
 * @param repo the repository
 * @param since the earliest commit time to read
 */
function loginsBySha(repo: string, since: Date): Map<string, string | null> {
  return new Map(rows().mainCommitLoginsSince({ repo, since, run: hostRun }).map((commit) => [commit.sha, commit.login]));
}

/**
 * Merged pull requests since `since`: author, title and body. No `commits` connection -- GraphQL refuses it at this page size (measured 2026-10-01: 1,000,000 nodes against a 500,000 limit).
 * It reads a connection, not a GitHub search: 50 pages of 100 is the 5,000 the search was given, and a window past them is refused, not cut.
 * @param repo the repository
 * @param since the earliest merge time to read
 * @returns the pull requests by number, with their author, title and body
 */
function mergedPullRequests(repo: string, since: Date): Map<number, { author: string | null; title: string; body: string; }> {
  const merged = rows().mergedPullsSince({ repo, since, maxPages: MERGED_WINDOW_PAGES, run: hostRun });
  return new Map(merged.map((pull) => [pull.number, { author: pull.author, title: pull.title, body: pull.body }]));
}

/**
 * The branch commits a first-parent commit stands for. A merge the PR subject names carries its branch's commits; any
 * other commit (a squash, a direct push, a manual merge) stands for itself, so its own login is an actor and is never
 * silently dropped.
 * @param git runs a `git` command in the checkout
 * @param commit the first-parent commit
 * @param commit.sha its sha
 * @param commit.parents its parent shas
 * @param commit.subject its subject line
 */
function carriedShas(git: Run, commit: { sha: string; parents: string[]; subject: string; }): string[] {
  if (!MERGE_SUBJECT.test(commit.subject) || commit.parents.length !== 2) return [commit.sha];
  return git(["log", `${commit.parents[0]}..${commit.parents[1]}`, "--no-merges", "--format=%H"]).split("\n").filter(Boolean);
}

/**
 * The pull request a first-parent commit belongs to: a merge's `#N`, or a single-parent commit's `(#N)` suffix.
 * @param commit the first-parent commit
 * @param commit.subject its subject line
 * @param commit.parents its parent shas
 */
function pullRequestNumber({ subject, parents }: { subject: string; parents: string[]; }): number | null {
  const merge = MERGE_SUBJECT.exec(subject);
  const squash = parents.length < 2 ? SQUASH_SUBJECT.exec(subject) : null;
  const named = merge ?? squash;
  return named ? Number(named[1]) : null;
}

/**
 * A READ AGAINST A STALE BASE IS NOT A READING (#3096). `base` is a ref in the checkout that ran the gate, and the tick's
 * `primary:update` is `ExecStartPre=-`, so a failed update is ignored and the log is read as of whenever it last worked,
 * while the logins come live. Throws, naming both shas, when `base` is not the head `main` has now -- and says whether the
 * checkout is behind or is not the project's at all (#3363: the tick ran git in the tool's checkout, and "stale" was false).
 * @param options what the check compares
 * @param options.git runs a `git` command in the checkout
 * @param options.repo the repository whose `main` is live
 * @param options.base the ref the read was made from
 */
export function assertBaseIsLive({ git, repo, base }: { git: Run; repo: string; base: string; }) {
  const local = git(["rev-parse", base]).trim();
  const live = rows().mainShaOf({ repo, run: hostRun });
  if (local !== live) throw new Error(whyNotLive({ git, repo, base, local, live }));
}

/**
 * WHY a base is not main's head, which is two different facts with two different remedies (#3363): the checkout is the
 * project's and BEHIND (update it), or it is ANOTHER REPOSITORY's (point the read at the project's). Told apart by the
 * checkout's `origin`; one that cannot be read says so and claims neither.
 * @param options what the check compares
 * @param options.git runs a `git` command in the checkout
 * @param options.repo the repository whose `main` is live
 * @param options.base the ref the read was made from
 * @param options.local the base ref's sha
 * @param options.live main's sha on GitHub
 */
function whyNotLive({ git, repo, base, local, live }: { git: Run; repo: string; base: string; local: string; live: string; }): string {
  const seen = `the base ref ${base} is ${local} but main is ${live} on GitHub`;
  let origin;
  try {
    origin = git(["remote", "get-url", "origin"]).trim();
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message.split("\n")[0] : String(cause);
    return `${seen}: this checkout is stale, or it is not ${repo}'s (its origin could not be read: ${reason}), so the log it reads is not main's`;
  }
  if (!namesRepository(origin, repo)) {
    return `${seen}: the checkout this read ran git in is ${origin}, not ${repo}, so the log it reads is another repository's. It is not stale; it is the wrong checkout`;
  }
  return `${seen}: this checkout is stale, so the log it reads is not main's`;
}

/**
 * Whether a remote URL names `repo` (`https://github.com/o/r.git`, `git@github.com:o/r`): the LAST two path segments, so `o/r-fork` and `x/o/r` are other repositories.
 * @param url the remote's URL
 * @param repo the repository's name, `owner/name`
 */
function namesRepository(url: string, repo: string) {
  const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[/:])${escaped}(?:\\.git)?/?$`, "i").test(url.trim());
}

/**
 * The CLI: print the line (`--list` adds one row per counted change, `--json` the whole reading). Exit 0 when the read succeeded, 1 when it was refused -- the count is "unknown", and a caller must be able to tell.
 * @param argv the command-line arguments, after the program name
 * @param deps what the run reads from and writes to
 * @param deps.read the changes reader
 * @param deps.now the time of this run
 * @param deps.out where the printed lines go
 */
export function main(argv: string[] = process.argv.slice(2), { read = gatherChanges(), now = new Date(), out = console.log }: { read?: ReturnType<typeof gatherChanges>; now?: Date; out?: (s: string) => void; } = {}): number {
  const { days, json, list } = parseArgs(argv);
  const reading = readLedger({ read, now, days });
  out(json ? JSON.stringify(reading, null, 2) : ledgerLine(reading));
  if (list && !json && reading.current) {
    for (const e of reading.current.entries) out(`  ${e.key} [${e.via}] ${e.humans.join(",")} ${e.title.slice(0, 70)}`);
  }
  return reading.status === "read" ? 0 : 1;
}

/**
 * Parse `--days N`, `--json` and `--list`; the rest is refused rather than ignored.
 * @param argv the command-line arguments, after the program name
 */
function parseArgs(argv: string[]) {
  const days = argv.includes("--days") ? Number(argv[argv.indexOf("--days") + 1]) : WINDOW_DAYS;
  const unknown = argv.filter((a, i) => !["--days", "--json", "--list"].includes(a) && argv[i - 1] !== "--days");
  if (!Number.isInteger(days) || days < 1 || unknown.length > 0) {
    throw new Error(`usage: hand-fix-ledger.ts [--days N] [--json] [--list]${unknown.length ? ` (unknown: ${unknown.join(" ")})` : ""}`);
  }
  return { days, json: argv.includes("--json"), list: argv.includes("--list") };
}

/**
 * The line a state reading and the daily retrospective carry. Names the counts by mechanism, what was left out and
 * why, and the trend -- a bare number is a reading with no way to tell whether it is falling.
 * @param reading the reading to print
 */
export function ledgerLine(reading: ReturnType<typeof readLedger>): string {
  if (reading.status === "unknown" || reading.current === null) {
    return `HAND FIXES (last ${reading.days}d, target 0): UNKNOWN -- the read was refused (${reading.why}). `
      + "This is not zero.";
  }
  const current = reading.current;
  const unread = current.unread.length > 0 ? `; ${current.unread.length} change(s) UNREAD (an author resolves to no account)` : "";
  const excluded = current.excluded.length > 0 ? `; ${current.excluded.length} excluded as ${NOT_A_HAND_FIX.join("/")}` : "";
  return `HAND FIXES (last ${reading.days}d, target 0): ${current.count} (${current.derived} derived, ${current.declared} declared, `
    + `${current.both} both) of ${current.examined} changes, ${current.humanAuthored} of them PRs a human account authored; latest `
    + `${current.latest?.slice(0, 10) ?? "none"}; previous ${reading.days}d: ${reading.previous}, ${reading.trend}`
    + `${excluded}${unread}.`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = main();
}
