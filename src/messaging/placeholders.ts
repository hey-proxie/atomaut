import { attempt } from "../lib/attempt.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { present } from "../lib/present.ts";
import type { AsyncRowsRun } from "../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../plugins/rows.ts";
import { describeError } from "./ledger/ledger.ts";
import type { FleetFiles, GhReadersOptions, GithubApi, NoteSite, Parsed, Placeholder, PlaceholderFailure, PlaceholderReads, PollStamp, QuoteSource, Readers, ReadSite, ReadTally, RunStatus, ThingOutcome, TypedEntry, VocabularyEntry } from "./placeholders.types.ts";
import type { IssueAnswer } from "./sources/answers.types.ts";
import { readFleetRoster } from "./sources/readers/fleet-roster.ts";
import { readLastTick } from "./sources/readers/gate-unit.ts";
import { readLastMerge } from "./sources/readers/last-merge.ts";
import { readWaitingRows } from "./sources/readers/waiting-rows.ts";
import { answerOf, isCommentAnswer, isIssueAnswer, isPullAnswer, isReleaseAnswer, isRunAnswer, labelName } from "./sources/stall.ts";

/** Stands in for a placeholder while the free text around it is judged. NUL cannot be typed into a chat message and never matches a word or a digit. */
export const MASK = "\0";
/** A verbatim quote is given whole or not at all: a cut quote is a different statement. */
export const QUOTE_LIMIT = 1000;
const ROWS_PER_PAGE = 100;
const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
/**
 * A field may be hyphenated (`workers-up`) or dotted (`last-tick.age`). An id is greedy, so with one the field is still the last dotted segment.
 */
const GRAMMAR = /^([a-z]+(?:-[a-z]+)*)(?::(.+))?\.([a-z]+(?:[-.][a-z]+)*)$/;
const NUMBER = /^[1-9]\d*$/;
/** A systemd unit name. It starts with a letter or digit so it can never be read as a flag by `systemctl show`. */
const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@-]*$/;
/** `owner/name`, each part starting with a letter or digit, so it can never be read as a flag and cannot climb out of `repos/<owner>/<name>/`. */
const REPOSITORY = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/;

/**
 * `{{run:ID.status}}`: where a run is while it runs (`queued`, `in_progress`), and its conclusion once it has one, so one field follows a run from start to end.
 * A run GitHub calls `completed` that carries no conclusion is a throw and not "completed": that word is the status, never a final state.
 * @param run the run's status and conclusion
 * @param run.status the run's status, such as `queued` or `completed`
 * @param run.conclusion the run's conclusion, or null while it has none
 */
function runStatus({ status, conclusion }: RunStatus): string {
  return fieldValue(conclusion ?? (status === "completed" ? null : status), "the run's status");
}

/**
 * Returns `value`, which must be a non-empty string. `undefined`, `null` and an empty string are failures too: a placeholder that rendered as nothing would read, to the chairman, as "nothing to report".
 * @param value the value read for a field
 * @param what the field's name, for the error
 */
function fieldValue(value: unknown, what: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${what} came back empty`);
  return value;
}

/**
 * The conclusion, which a run still in progress does not have.
 * @param run the run's status and conclusion
 * @param run.status the run's status, shown in the error
 * @param run.conclusion the run's conclusion, or null while it has none
 */
function runConclusion({ status, conclusion }: RunStatus): string {
  if (conclusion === null || conclusion === undefined) throw new RangeError(`the run has not concluded (status ${status})`);
  return fieldValue(conclusion, "the conclusion");
}

/**
 * The body quoted line by line, then the link: the one thing to act on.
 * @param comment the comment as GitHub has it
 * @param comment.body the comment's text
 * @param comment.url the link to the comment
 */
function quoteOf({ body, url }: QuoteSource): string {
  const text = fieldValue(body, "the comment's body").replaceAll('\r\n', "\n").trimEnd();
  if (text.length > QUOTE_LIMIT) throw new RangeError(`the comment is ${text.length} characters, over the ${QUOTE_LIMIT} a verbatim quote may be`);
  return `${text.split("\n").map((line) => `> ${line}`).join("\n")}\n${fieldValue(url, "the comment's link")}`;
}

/**
 * The names, and how old the poll is: the stamp is the send's, the reading is fleet-watch's.
 * @param names the names to list
 * @param reading the fleet-watch poll the names came from
 * @param reading.polledAt when the poll was taken, in milliseconds
 * @param at when the message is sent, in milliseconds
 */
function namesOf(names: string[], { polledAt }: PollStamp, at: number): string {
  return `${names.length === 0 ? "none" : names.join(", ")} (fleet-watch poll ${describeAge(at - polledAt)} ago)`;
}

/**
 * "3d 4h", "2h 15m" or "40m": the two most significant units, never a rounded-up one.
 * @param elapsedMs the age, in milliseconds
 */
export function describeAge(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new RangeError(`an age of ${elapsedMs} ms is not an age`);
  const minutes = Math.floor(elapsedMs / MS_PER_MINUTE);
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours >= HOURS_PER_DAY) return `${Math.floor(hours / HOURS_PER_DAY)}d ${hours % HOURS_PER_DAY}h`;
  return hours > 0 ? `${hours}h ${minutes % MINUTES_PER_HOUR}m` : `${minutes}m`;
}

/**
 * An entry of the vocabulary, whose read hands on what it read only as something that renders its fields.
 * @param entry the entry as it is written down
 * @param entry.fields how each field of what was read renders
 * @param entry.read what is fetched
 * @param entry.id the shape its id must have
 * @param entry.idName what the id is called
 */
function entryOf<Value>({ fields, read, ...shape }: TypedEntry<Value>): VocabularyEntry {
  return {
    ...shape, fields: Object.keys(fields),
    read: async (readers, id) => {
      const value = await read(readers, id);
      return (field, at) => fields[field](value, at);
    },
  };
}

/**
 * kind -> `id` (the shape its id must have, null when it takes none), `idName` (what the id is called in `PLACEHOLDER_NAMES`), `read` (what is fetched,
 * once per thing), `fields` (how each field renders).
 * An unknown kind, an unknown field, an id of the wrong shape and a stray `{{` are PROBLEMS, found before any read is made: a reply cannot ask for a fact this file does not know how to check.
 */
const VOCABULARY: Readonly<Record<string, VocabularyEntry>> = Object.freeze({
  issue: entryOf({
    id: NUMBER, idName: "number", read: (readers, id) => readers.issue(Number(id)),
    fields: {
      number: (value) => String(value.number),
      state: (value) => fieldValue(value.state, "the state"),
      labels: (value) => (value.labels.length === 0 ? "no labels" : [...value.labels].toSorted(compareCodeUnits).join(", ")),
    },
  }),
  pr: entryOf({
    id: NUMBER, idName: "number", read: (readers, id) => readers.pr(Number(id)),
    fields: {
      number: (value) => String(value.number),
      state: (value) => fieldValue(value.state, "the state"),
      review: (value) => fieldValue(value.review, "the review decision"),
    },
  }),
  run: entryOf({ id: NUMBER, idName: "id", read: (readers, id) => readers.run(Number(id)), fields: { status: runStatus, conclusion: runConclusion } }),
  ready: entryOf({ id: null, read: (readers) => readers.ready(), fields: { count: (value) => String(value.count) } }),
  open: entryOf({ id: null, read: (readers) => readers.open(), fields: { count: (value) => String(value.count) } }),
  "last-merge": entryOf({ id: null, read: (readers) => readers.lastMerge(), fields: { age: (value, at) => describeAge(at - value.at) } }),
  unit: entryOf({ id: UNIT_NAME, idName: "unit", read: (readers, id) => readers.unit(String(id)), fields: { state: (value) => fieldValue(value.state, "the state") } }),
  comment: entryOf({ id: NUMBER, idName: "id", read: (readers, id) => readers.comment(Number(id)), fields: { quote: (value) => quoteOf(value) } }),
  fleet: entryOf({
    id: null, read: (readers) => readers.fleet(),
    fields: { "workers-up": (value, at) => namesOf(value.up, value, at), "workers-down": (value, at) => namesOf(value.down, value, at) },
  }),
  gate: entryOf({ id: null, read: (readers) => readers.gate(), fields: { "last-tick.age": (value, at) => describeAge(at - value.at) } }),
  release: entryOf({ id: REPOSITORY, idName: "repo", read: (readers, id) => readers.release(String(id)), fields: { latest: (value) => fieldValue(value.tag, "the release's tag") } }),
});

/** Every placeholder the vocabulary parses, as `kind[:<id>].field`: the list a brief may name, pinned by a test because the brief restates it. `unchecked:` wraps any of them. */
export const PLACEHOLDER_NAMES = Object.freeze(
  Object.entries(VOCABULARY).flatMap(([kind, entry]) => entry.fields.map((field) => `${kind}${entry.id === null ? "" : `:<${entry.idName}>`}.${field}`)),
);

/**
 * Splits `text` into the words and the placeholders in them. `masked` is `text` with each placeholder replaced by `MASK`; `problems` is every
 * placeholder that is not in the vocabulary, and a stray brace.
 */
export function parsePlaceholders(text: string): Parsed {
  const written = /\{\{([^{}]*)\}\}/g;
  const parsed: Omit<Parsed, "masked"> = { segments: [], placeholders: [], problems: [] };
  const cursor = addPlaceholdersIn(parsed, text, written);
  parsed.segments.push(text.slice(cursor));
  const masked = text.replaceAll(written, () => MASK);
  if (/\{\{|\}\}/.test(masked)) parsed.problems.push({ placeholder: null, reason: "a '{{' or '}}' that does not open or close a placeholder" });
  return { ...parsed, masked };
}

function addPlaceholdersIn(parsed: Omit<Parsed, "masked">, text: string, written: RegExp): number {
  let cursor = 0;
  for (const found of text.matchAll(written)) {
    addPlaceholder(parsed, text.slice(cursor, found.index), found);
    cursor = found.index + found[0].length;
  }
  return cursor;
}

/** Adds to `parsed` the words `between` and then the placeholder `found`, or the problem with it. */
function addPlaceholder(parsed: Omit<Parsed, "masked">, between: string, found: RegExpExecArray): void {
  parsed.segments.push(between);
  const read = attempt(() => parseOne(found[0], found[1]));
  if (!read.ok) {
    parsed.problems.push({ placeholder: found[0], reason: (read.error as Error).message });
    return;
  }
  parsed.placeholders.push(read.value);
  parsed.segments.push(read.value);
}

/**
 * `raw` is `{{...}}` as written; `inner` is what is between the braces. @throws {TypeError}
 * `unchecked` names a placeholder that is valid and reads nothing: it renders as `[pr:2881.state]` and claims nothing about it. A refusal is built from it, so the refusal passes the same checker that refused the original, and its argument must itself be a placeholder, not words, so it cannot smuggle a claim.
 */
function parseOne(raw: string, inner: string): Placeholder {
  const match = /^unchecked:(.+)$/.exec(inner);
  if (match === null) return parseSpec(raw, inner);
  const named = parseSpec(raw, match[1]);
  return { ...named, fixed: `[${match[1]}]` };
}

/**
 * `spec` is `kind[:id].field`. @throws {TypeError} when `spec` is not in the vocabulary
 * @param raw the placeholder as written, for the error
 * @param spec the text between the braces
 */
function parseSpec(raw: string, spec: string): Placeholder {
  const match = GRAMMAR.exec(spec);
  if (match === null) throw new TypeError(`${raw}: not of the form {{kind:id.field}} or {{kind.field}}`);
  const [, kind, id = null, field] = match;
  const entry = Object.hasOwn(VOCABULARY, kind) ? VOCABULARY[kind] : undefined;
  if (entry === undefined) throw new TypeError(`${raw}: "${kind}" is not a kind of fact (the kinds: ${Object.keys(VOCABULARY).join(", ")}, unchecked)`);
  const isIdRefused = (entry.id === null) !== (id === null) || (entry.id !== null && !entry.id.test(String(id)));
  if (isIdRefused) throw new TypeError(`${raw}: "${kind}" ${entry.id === null ? "takes no id" : "needs an id of the right shape"}`);
  if (!entry.fields.includes(field)) throw new TypeError(`${raw}: "${kind}" has no field "${field}" (its fields: ${entry.fields.join(", ")})`);
  return { raw, kind, id, field };
}

/**
 * The words with each placeholder replaced by what was read.
 * @param segments the words and the placeholders, in order
 * @param values what was read for each placeholder's raw text
 */
export function renderSegments(segments: (string | Placeholder)[], values: Map<string, string>): string {
  return segments.map((segment) => (typeof segment === "string" ? segment : String(values.get(segment.raw)))).join("");
}

/**
 * Reads every thing the placeholders name, ONCE each, in parallel, and renders each placeholder's field. EVERY failure is collected: the caller is told
 * all of what could not be checked, not just the first. `at` is when the reads finished.
 * @param placeholders the placeholders the text has, as parsed
 * @param options what the reads are made with
 * @param options.readers the reads, one per kind
 * @param options.now the clock, read once the reads finish
 */
export async function readPlaceholders(placeholders: Placeholder[], { readers, now }: ReadSite): Promise<PlaceholderReads> {
  const reads = placeholders.filter((placeholder) => placeholder.fixed === undefined);
  const things = [...new Set(reads.map((placeholder) => `${placeholder.kind}:${placeholder.id ?? ""}`))];
  const settled: Map<string, ThingOutcome> = new Map(await Promise.all(things.map(async (thing) => [thing, await readThing(thing, readers)] as [string, ThingOutcome])));
  const at = now();
  const values: Map<string, string> = new Map(placeholders.filter((placeholder) => placeholder.fixed !== undefined).map((placeholder) => [placeholder.raw, String(placeholder.fixed)]));
  const failures: PlaceholderFailure[] = [];
  noteReads(reads, settled, { values, failures, at });
  return { values, failures, at };
}

function noteReads(reads: Placeholder[], settled: Map<string, Awaited<ReturnType<typeof readThing>>>, tally: ReadTally): void {
  for (const placeholder of reads) {
    const outcome = present(settled.get(`${placeholder.kind}:${placeholder.id ?? ""}`), "what was read for a placeholder");
    notePlaceholderValue({ placeholder, outcome, ...tally });
  }
}

function notePlaceholderValue({ placeholder, outcome, values, failures, at }: NoteSite): void {
  try {
    if ("error" in outcome) throw outcome.error;
    values.set(placeholder.raw, outcome.render(placeholder.field, at));
  } catch (error) {
    if (failures.every((failure) => failure.placeholder !== placeholder.raw)) failures.push({ placeholder: placeholder.raw, reason: describeError(error) });
  }
}

/**
 * `thing` is `kind:id`. Returns the read, or why it failed: never a throw.
 * @param thing the kind and id of what is read
 * @param readers the reads, one per kind
 */
async function readThing(thing: string, readers: Readers): Promise<ThingOutcome> {
  const [kind, ...rest] = thing.split(":");
  const id = rest.join(":");
  try {
    return { render: await VOCABULARY[kind].read(readers, id === "" ? null : id) };
  } catch (error) {
    return { error };
  }
}

/**
 * The real reads. `gh` takes an argv and resolves to what it printed; `systemctl` the same for `--user show`. Both are the caller's, so a test owns them
 * and so does the host (which decides which account `gh` is). `readLastMerge` and `readWaitingRows` are `sources/readers/`'s, so "the last merge" and "ready"
 * mean here what they mean to the watch's readers.
 *
 * `fleet` and `gate` read FILES, not GitHub, so the host that has them names them (`fleet`: the two files `fleet-watch` writes; `gateRecordPath`: the record
 * the tick writes at the end of `main()`). A host that names none gets a reader that refuses and says so, never a guess at a path.
 *
 * `repo` is the tracker's repository. A host with no project (a ticket-only one, HEY-104) names none: the readers of its rows and pull requests then refuse by name, as `fleet` and `gate` do without their files.
 * The issues endpoint answers for a pull request too, and "the row's state" of one would be a different fact than its pull request's.
 * `reviewDecision` is EMPTY when the base requires no approval (`.claude/rules/main-review-requirement.md`): that is a reading, and it says "none".
 * `systemctl show` of a name it has never heard of prints `ActiveState=inactive`: a false reading of a unit that does not exist.
 * `releases/latest` is the newest PUBLISHED release: a draft or a prerelease is not "the newest release" to the chairman either.
 * @param options the reads' dependencies, as the host supplies them
 * @param options.gh runs GitHub's API calls
 * @param options.systemctl runs `systemctl` with the given argv and returns its output
 * @param options.repo the tracker's repository, or undefined on a host with no project
 * @param options.fleet the two fleet-watch files, when the host names them
 * @param options.gateRecordPath the record the work tick writes at its end, when the host names it
 * @param options.now the clock, in milliseconds
 */
export function createGhReaders({ gh, systemctl, repo, fleet, gateRecordPath, now = Date.now }: GhReadersOptions): Readers {
  const context: GhContext = {
    github: githubApiOf(gh), repo, gh, systemctl, fleet, gateRecordPath, now,
  };
  return { ...githubReaders(context), ...hostReaders(context) };
}

type GhContext = {
  github: ReturnType<typeof githubApiOf>;
  repo: string | undefined;
  gh: AsyncRowsRun;
  systemctl: (argv: string[]) => Promise<string>;
  fleet: FleetFiles | undefined;
  gateRecordPath: string | undefined;
  now: () => number;
};

function githubReaders(context: GhContext): Omit<Readers, "unit" | "fleet" | "gate"> {
  return {
    issue: (number) => readIssue(context, number), pr: (number) => readPr(context, number), run: (id) => readRun(context, id),
    ready: () => readReady(context), open: () => readOpen(context), lastMerge: () => lastMergeOf(context),
    comment: (id) => readComment(context, id), release: (name) => readRelease(context, name),
  };
}

function hostReaders(context: GhContext): Pick<Readers, "unit" | "fleet" | "gate"> {
  return { unit: (name) => readUnit(context, name), fleet: () => readFleet(context), gate: () => readGate(context) };
}

function githubApiOf(gh: AsyncRowsRun): GithubApi {
  return { api: async (path: string) => rows().restGetAsync({ path, run: gh }) };
}

async function readIssue(context: GhContext, number: number) {
  const issue = answerOf(await context.github.api(`repos/${trackerOf(context.repo)}/issues/${number}`), isIssueAnswer);
  if (issue.pull_request !== undefined) throw new TypeError(`${number} is a pull request: ask for {{pr:${number}.state}}`);
  return { number: issue.number, state: issue.state, labels: present(issue.labels, "the labels of an issue").map(labelName) };
}

async function readPr(context: GhContext, number: number) {
  const [answer, decision] = await Promise.all([context.github.api(`repos/${trackerOf(context.repo)}/pulls/${number}`), rows().pullReviewDecisionAsync({ repo: trackerOf(context.repo), number, run: context.gh })]);
  const pull = answerOf(answer, isPullAnswer);
  return { number: pull.number, state: pull.merged_at ? "merged" : pull.state, review: reviewWord(decision) };
}

/**
 * The review a pull request reads as: its decision, or "none" when there is none, the empty decision included.
 * @param decision the review decision GitHub gives, if any
 */
function reviewWord(decision: string | null): string {
  if (!decision) return "none";
  return decision;
}

async function readRun(context: GhContext, id: number) {
  const run = answerOf(await context.github.api(`repos/${trackerOf(context.repo)}/actions/runs/${id}`), isRunAnswer);
  return { status: String(run.status), conclusion: run.conclusion ?? null };
}

async function readReady(context: GhContext) {
  const waiting = await readWaitingRows({ github: context.github, repo: trackerOf(context.repo) });
  return { count: waiting.length };
}

async function readOpen(context: GhContext) {
  return { count: await countOpenRows(context.github, trackerOf(context.repo)) };
}

async function lastMergeOf(context: GhContext) {
  return { at: await readLastMerge({ github: context.github, repo: trackerOf(context.repo) }) };
}

async function readComment(context: GhContext, id: number) {
  const comment = answerOf(await context.github.api(`repos/${trackerOf(context.repo)}/issues/comments/${id}`), isCommentAnswer);
  return { body: comment.body, url: comment.html_url };
}

async function readRelease(context: GhContext, name: string) {
  const release = answerOf(await context.github.api(`repos/${name}/releases/latest`), isReleaseAnswer);
  return { tag: release.tag_name };
}

async function readUnit(context: GhContext, name: string) {
  const properties = parseProperties(await context.systemctl(["--user", "show", name, "-p", "ActiveState,LoadState"]));
  if (properties.LoadState === undefined || properties.LoadState === "not-found") throw new RangeError(`systemd has no unit named ${name}`);
  return { state: fieldValue(properties.ActiveState, "ActiveState") };
}

async function readFleet(context: GhContext) {
  if (context.fleet === undefined) throw new TypeError("this host named no fleet-watch state files, so the fleet cannot be read");
  return readFleetRoster({ ...context.fleet, now: context.now() });
}

async function readGate(context: GhContext) {
  if (context.gateRecordPath === undefined) throw new TypeError("this host named no work-tick completion record, so the gate cannot be read");
  return readLastTick({ recordPath: context.gateRecordPath });
}

function trackerOf(repository: string | undefined): string {
  if (repository === undefined) throw new TypeError("this host has no project, so the rows and pull requests of a tracker cannot be read from it");
  return repository;
}

/** `text` is `systemctl show` output, `Key=value` per line. */
function parseProperties(text: string): Record<string, string> {
  return Object.fromEntries(text.split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
}

/**
 * How many ROWS are open: the issues, never the pull requests the issues endpoint lists beside them (`repos/<repo>.open_issues_count` counts both, so it is
 * not this fact). `github` lists the issues of `repo`, paged to the end, so a count over one page is the count and not the page's size.
 * @param github the GitHub API calls the count is read through
 * @param repository the repository whose open rows are counted
 */
async function countOpenRows(github: GithubApi, repository: string): Promise<number> {
  let count = 0;
  let page = 1;
  let listed: IssueAnswer[];
  do {
    listed = await openIssuesPage(github, `repos/${repository}/issues?state=open&per_page=${ROWS_PER_PAGE}&page=${page++}`);
    count += listed.filter((issue) => issue.pull_request === undefined).length;
  } while (listed.length >= ROWS_PER_PAGE);
  return count;
}

/** One page of the issues endpoint at `path`, as `github` answers it. @throws {TypeError} when that is not a list */
async function openIssuesPage(github: GithubApi, path: string): Promise<IssueAnswer[]> {
  const listed = await github.api(path);
  if (!Array.isArray(listed)) throw new TypeError("GitHub's list of open issues was not a list");
  return listed.map((issue) => answerOf(issue, isIssueAnswer));
}
