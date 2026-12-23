// @ts-check
/**
 * What a change hint asks the board to read, and how often (HEY-287). Nothing here writes state from a hint: only what the code host then answers is recorded.
 *
 * AT MOST ONE HINTED READ OF A REPOSITORY EVERY 20 s: the first hint reads at once, and those that follow within the window join one read at its end. The read of a closed or reopened pull request is not held back.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { canonicalPull, repositorySlugOf } from "../board-view/pull-url.ts";
import type { ChangeHint } from "./hint.ts";

/** How long after a hinted read of a repository the next one waits, in ms. */
export const READ_WINDOW_MS = 20_000;

/** A pull request the board holds open, with the head commits it has on record for it. */
export type HeldPull = Readonly<{ url: string; heads: readonly string[] }>;

/** What the board does for hints: what it holds open, the read of how one stands, and the read of some pull requests of one repository. */
export type HintedReads = Readonly<{
  openPulls(): readonly HeldPull[];
  recordStanding(url: string): Promise<void>;
  readPulls(urls: readonly string[]): Promise<void>;
}>;

export type ReadRequestDeps = Readonly<{
  reads: HintedReads;
  log: (line: string) => void;
  /** Runs `run` once, `ms` from now. */
  later: (run: () => void, ms: number) => void;
}>;

/** The pull requests of each repository waiting for the end of its window (a repository with no entry has no window open), and the reads of how a pull request stands that are under way. */
type Waiting = Readonly<{ windows: Map<string, Set<string>>; standing: Map<string, Promise<void>> }>;

/** What the reads of some hints are made with. */
type Asking = Readonly<{ deps: ReadRequestDeps; waiting: Waiting }>;

/**
 * The function that takes hints and asks for their reads.
 * @param deps the board's reads, the log and the timer
 */
export function readRequests(deps: ReadRequestDeps): (hints: readonly ChangeHint[]) => void {
  const asking: Asking = { deps, waiting: { windows: new Map(), standing: new Map() } };
  return (hints) => {
    const open = deps.reads.openPulls();
    const wanted = new Map<string, string[]>();
    for (const hint of hints) takeHint(asking, { hint, open, wanted });
    for (const [repo, urls] of wanted) askFor(asking, repo, urls);
  };
}

/**
 * Takes one hint: how a closed pull request ended is read now, as is how one stands whose state may have changed, and the rest add to what is `wanted` of their repository. A hint for a repository with no pull request open on the board is dropped, but a reopened pull request is asked about first:
 * the board may hold it as closed, and then does not count it open.
 * @param asking the deps and what is waiting
 * @param taken the hint, the board's open pull requests, and the reads gathered so far
 * @param taken.hint the hint
 * @param taken.open the pull requests the board holds open
 * @param taken.wanted the pull requests to read, by repository
 */
function takeHint(asking: Asking, { hint, open, wanted }: Readonly<{ hint: ChangeHint; open: readonly HeldPull[]; wanted: Map<string, string[]> }>): void {
  const repo = hint.repo.toLowerCase();
  if (hint.kind === "reopened" || hint.kind === "state") readReopened(asking, hint);
  const held = open.filter(({ url }) => repositorySlugOf(url)?.toLowerCase() === repo);
  if (held.length === 0) return;
  if (hint.kind === "closed") return readClosed(asking, held, hint);
  const urls = targetsOf(held, hint);
  if (urls.length > 0) wanted.set(repo, [...(wanted.get(repo) ?? []), ...urls]);
}

/**
 * The pull requests to read for a `hint` about a repository whose pull requests `held` the board has open. An issue's number is read only when it is one of them. A check that names no pull request is the one whose head it checked, else the
 * repository's.
 * @param held the board's open pull requests of the repository
 * @param hint what it says to read
 */
function targetsOf(held: readonly HeldPull[], hint: ChangeHint): string[] {
  if (hint.number !== null) {
    const named = namedBy(held, hint);
    return hint.kind === "issue" && !named.isHeld ? [] : [named.url];
  }
  const checked = held.filter(({ heads }) => hint.sha !== null && heads.includes(hint.sha));
  return (checked.length > 0 ? checked : held).map(({ url }) => url);
}

/**
 * The address the board holds in `held` for the pull request the `hint` numbers, or the one GitHub gives it.
 * @param held the board's open pull requests of the repository
 * @param hint a hint with a number
 */
function namedBy(held: readonly HeldPull[], hint: ChangeHint): Readonly<{ url: string; isHeld: boolean }> {
  const address = `https://github.com/${hint.repo}/pull/${hint.number}`;
  const found = held.find(({ url }) => canonicalPull(url) === canonicalPull(address));
  return { url: found?.url ?? address, isHeld: found !== undefined };
}

/**
 * Reads how the closed pull request the `hint` numbers ended, when the board holds it open in `held` and no such read is under way.
 * @param asking the deps and what is waiting
 * @param held the board's open pull requests of the repository
 * @param hint a closed pull request's hint
 */
function readClosed(asking: Asking, held: readonly HeldPull[], hint: ChangeHint): void {
  const { url, isHeld } = namedBy(held, hint);
  if (isHeld && !asking.waiting.standing.has(canonicalPull(url))) readStanding(asking, url);
}

/**
 * Reads how the pull request the `hint` numbers stands (reopened, or its state may have changed), after any read of it under way, which may have begun while it was closed.
 * @param asking the deps and what is waiting
 * @param hint a reopened pull request's hint, or a `state` one
 */
function readReopened(asking: Asking, hint: ChangeHint): void {
  readStanding(asking, namedBy([], hint).url);
}

/**
 * Has the board read and record how the pull request at `url` stands, after the read of it under way, if there is one.
 * @param asking the deps and what is waiting
 * @param url the pull request's address
 */
function readStanding(asking: Asking, url: string): void {
  const { standing } = asking.waiting;
  const pull = canonicalPull(url);
  const read = () => saidOnFailure(asking.deps, `how ${url} stands could not be recorded`, () => asking.deps.reads.recordStanding(url));
  const reading: Promise<void> = (standing.get(pull)?.then(read) ?? read()).then(() => {
    if (standing.get(pull) === reading) standing.delete(pull);
  });
  standing.set(pull, reading);
}

/**
 * Reads `urls` of `repo` now and opens its window, or keeps them for the end of the window that is open.
 * @param asking the deps and what is waiting
 * @param repo the repository, lower-cased
 * @param urls the pull requests to read
 */
function askFor(asking: Asking, repo: string, urls: readonly string[]): void {
  const held = asking.waiting.windows.get(repo);
  if (held !== undefined) return void urls.forEach((url) => held.add(url));
  asking.waiting.windows.set(repo, new Set());
  asking.deps.later(() => endWindow(asking, repo), READ_WINDOW_MS);
  void saidOnFailure(asking.deps, `${repo} could not be read`, () => asking.deps.reads.readPulls([...new Set(urls)]));
}

/**
 * Closes the window of `repo`, and reads what gathered in it, which opens the next.
 * @param asking the deps and what is waiting
 * @param repo the repository, lower-cased
 */
function endWindow(asking: Asking, repo: string): void {
  const gathered = [...(asking.waiting.windows.get(repo) ?? [])];
  asking.waiting.windows.delete(repo);
  if (gathered.length > 0) askFor(asking, repo, gathered);
}

/**
 * Makes a hinted `read`, and says `failure` when it rejects: the timers make the same read.
 * @param deps the log
 * @param failure what could not be done
 * @param read the call that reads
 */
async function saidOnFailure(deps: ReadRequestDeps, failure: string, read: () => Promise<void>): Promise<void> {
  const done = await attemptAsync(read);
  if (!done.ok) deps.log(`change hints: ${failure}, and the timers read it: ${messageOf(done.error)}`);
}
