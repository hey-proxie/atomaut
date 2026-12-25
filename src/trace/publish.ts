/**
 * a11ign/a11ign#3515: the trace pages, regenerated after each merge and at least hourly, into ONE directory that `tailscale serve` publishes to the tailnet and
 * nowhere else (the chairman's order on #3494, 2026-10-04: "regenerates both pages after each merge into a directory on the agents host ... nothing goes public").
 *
 *   node src/trace/publish.ts [--out <dir>] [--max-age-minutes <n>] [--recent <n>] [--row <n>]... [--calls <n>]
 *
 * `--row` names a row OR a pull request (`trace`'s own subject: a pull request draws the row it closes, so the page is titled by that row); one that closes SEVERAL rows is refused loudly, because
 * `trace` then writes a page per row at other paths and the one expected is not there.
 *
 * THE TRIGGER IS A TIMER THAT ASKS A QUESTION, NOT A CALL IN THE GATE'S TICK. The tick is a model-free script that must stay short (#3566 is cutting it down), the pages take
 * minutes the first time, and a timer fires on the clock whether or not a session is awake. So `trace-publish.timer` runs this every ten minutes and this DECIDES: it reads the head of
 * `main` in every code repository the project declares (one REST call each), compares them with the heads it stamped at its last publication, and regenerates only when one moved
 * or the stamp is older than `--max-age-minutes` (the "at least hourly otherwise"). A run that finds neither does nothing and says so, which is what keeps a ten-minute clock from
 * being a regeneration loop. A merge reaches the pages within one tick; a head that moved is any merge, because `main` is only reached by merging.
 *
 * WHAT IS DRAWN: the across-rows process map over the last seven days, and the swimlane of the most recently CLOSED rows of the tracker repository, closed in those seven days (`--recent`, plus any `--row`
 * named), because a swimlane is per row and the chairman looks at a row that has just finished. An `index.html` links them and says what the publication was read at.
 *
 * WHAT IS ASKED OF GITHUB IS ASKED LESS (a11ign/a11ign#4077, #4055 move 11). The head of `main` of each repository is a conditional GET: the ETag GitHub sent is kept beside the pages (`.validators.json`) with the sha it
 * belonged to, and the next run sends it as `If-None-Match`; a 304 is answered from the kept sha, and GitHub does not charge a 304 to the primary rate limit (its documentation says so; it is not measured here). The
 * closed-rows list is NOT conditional, because MEASURED 2026-10-08 its ETag does not survive three minutes (the same page, the same content, a different ETag: 13 of 13 pages came back 200); it is read newest-UPDATED
 * first and STOPS as soon as no unread issue can change the answer (see `recentClosedRows`), which is one page where it was thirteen. A row's swimlane is redrawn only when its issue's `updated_at` moved since the page was
 * drawn (or the page is a day old), because the closed rows that fill it change rarely and each redraw is about eighteen `gh` calls inside `trace`. THE SAFE DIRECTION OF EVERY DOUBT IS TO ASK AGAIN: a missing, corrupt or
 * ill-shaped store sends no validator, an unreadable stamp redraws every page, and a row whose input is unknown (a `--row` that is not in the recent set) is always redrawn. The map is NOT skipped on an unchanged GitHub:
 * it is drawn from the local store too, which no validator can vouch for.
 *
 * A FAILURE IS AN ERROR, NEVER AN EMPTY DIRECTORY. Every page is rendered into a staging directory first and checked to exist and to be non-empty; what succeeded is moved into
 * place, what failed is listed, the stamp is NOT written (so the next tick retries), and the process exits non-zero, so the unit shows FAILED. Nothing here catches a write error
 * and carries on: the one `catch` that does carry on collects a renderer's failure so the other pages still publish, and it rethrows them all at the end.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stateEntryPath } from "../host/host-config.ts";
import { type Held, leaseTrace, type PutOff } from "./memory-share.ts";
import { esc } from "./swimlane.ts";
import { type Ask, conditionalReader, GH_MAX_BUFFER, ghAsk, headReader, readValidators, saveValidators } from "./conditional-github-reads.ts";
import { recentClosedRows, type WantedRow } from "./recent-closed-rows.ts";
export { CLOSED_ROWS_MAX_PAGES, recentClosedRows, type WantedRow } from "./recent-closed-rows.ts";
export { type Ask, type Validated, type Validators, VALIDATORS_FILE, conditionalReader, ghAsk, headReader, parseReply, readValidators, saveValidators } from "./conditional-github-reads.ts";

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
export const DEFAULT_MAX_AGE_MINUTES = 60;
export const DEFAULT_RECENT_ROWS = 6;
export const MAP_WINDOW_DAYS = 7;
/** A fifth of `trace`'s own default: the pool is the whole org's, an unread row is counted on the page, and the next run continues where this one stopped. */
const DEFAULT_MAP_CALLS = 300;
const RENDER_TIMEOUT_MS = 30 * MS_PER_MINUTE;
/** The least time between two publications that a moved head starts (A11-514): see `whyRun`. */
export const MIN_GAP_MS = 60 * MS_PER_MINUTE;
export const STAMP_FILE = ".published.json";
/** How long a row's page is trusted on its issue's `updated_at` alone: what the stamp cannot see (the local store, the sliding seven-day window `trace` is given) is bounded by redrawing a day later. */
export const ROW_PAGE_MAX_AGE_MS = MS_PER_DAY;
export const MAP_PAGE = "map.html";
const ROW_PAGE = /^row-(\d+)\.html$/;
const TRACE = join(dirname(fileURLToPath(import.meta.url)), "trace.ts");

/** The directory the host serves: in the state directory, beside the store's `trace/`. */
export const defaultOut = () => stateEntryPath("trace-pages");

/** What a row's page was drawn FROM (its issue's `updated_at`) and when. */
type DrawnRow = { input: string; at: number };
type Stamp = { at: number; heads: Record<string, string>; rows: Record<string, DrawnRow> };
/** One page to render: the map, or the swimlane of `row`. */
type Page = { kind: "map" | "row"; row?: number; out: string };
/** Renders one page, under the lease the batch holds. */
type Render = (page: Page, share?: Held) => void;
/** Takes the batch's lease, or says why it is put off. */
type Lease = () => Promise<Held | PutOff>;
/** What a run did: whether it published, why, which pages, and why it was put off when it was. */
type Published = { ran: boolean; reason: string | null; pages: string[]; held: string[]; putOff?: string; };

/** A stamp's rows, or none: a stamp from before row pages were remembered has no `rows`, and none means every row is drawn again. */
const stampedRows = (rows: any): Record<string, DrawnRow> => Object.fromEntries(Object.entries<any>(rows ?? {}).filter(([, row]) => typeof row?.input === "string" && Number.isFinite(row.at)));

/**
 * A page that is on disk and not empty: a renderer that exits 0 having written nothing is the empty directory this module exists to refuse.
 *
 * @param path the page's path
 */
const written = (path: string) => existsSync(path) && statSync(path).size > 0;

/**
 * Run `trace` for one page, as a child process: it is a command with its own ingest state, and a crash in it must not take the others down.
 *
 * @param options the run's inputs
 * @param options.calls the GitHub calls a process map may spend
 * @param options.now the time of the run, which the seven-day window ends at
 */
export const traceRenderer = ({ calls, now }: { calls: number; now: number; }) => ({ kind, row, out }: Page, share?: Held) => {
  const since = new Date(now - MAP_WINDOW_DAYS * MS_PER_DAY).toISOString();
  const args = kind === "map" ? ["--", "--map", "--out", out, "--since", since, "--calls", String(calls)] : ["--", String(row), "--html", "--out", out, "--since", since];
  const ran = spawnSync(process.execPath, [TRACE, ...args], { encoding: "utf8", timeout: RENDER_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER });
  if (ran.signal === "SIGKILL") share?.killed(kind);
  if (ran.status !== 0) throw new Error(`trace ${args.slice(1, 2).join("")} exited ${ran.status ?? ran.signal}: ${(ran.stderr || ran.error?.message || "").trim().split("\n").pop()}`);
};

async function main() {
  const { out, maxAgeMs, recent, rows, calls } = parseArgs(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const declaration = homeProjectDeclaration();
  const repos = [...new Set(declaration.code.map((entry: { repo: string; }) => entry.repo))];
  const now = Date.now();
  const lease = () => leaseTrace("trace-publish");
  const result = await runPublisher({ out, repos, trackerRepo: declaration.tracker[0].repo, recent, rows, ask: ghAsk, render: traceRenderer({ calls, now }), lease, now, maxAgeMs });
  console.log(saidOf(result, { out, maxAgeMs }));
}

/** The one line a run prints of its `result`: what it published into `out`, or why not, where `maxAgeMs` is the age a publication may reach. */
function saidOf(result: Published & { reads: { asked: number; notModified: number; }; }, { out, maxAgeMs }: { out: string; maxAgeMs: number; }): string {
  const asked = `GitHub reads: ${result.reads.asked}, answered 304: ${result.reads.notModified}`;
  if (result.putOff !== undefined) return `put off: ${result.putOff}; ${asked}`;
  return result.ran
    ? `published ${result.pages.join(", ")} into ${out}: ${result.reason}; kept as they were: ${result.held.join(", ") || "none"}; ${asked}`
    : `nothing to do: no head moved and the last publication is under ${Math.round(maxAgeMs / MS_PER_MINUTE)} minutes old; ${asked}`;
}

/**
 * Everything a run does, with GitHub behind `ask` and the renderer behind `render`: read the validators, publish, and write the validators back WHETHER OR NOT the publication succeeded (what GitHub said is true either way,
 * and a failed render should not also cost the next run its 304s). `lease` is taken only once a run is decided. `reads` is what the journal prints, so the share of 304s is on the unit's log and not only in the ledger.
 * The rows are asked for only once a run is decided, so an idle tick spends no call on them. A row named by `--row` that the list also holds is drawn from the list's input, and one it does not hold is drawn always (`null`).
 *
 * @param options the run's inputs
 * @param options.out the directory the pages are published into
 * @param options.repos the code repositories whose heads are read
 * @param options.trackerRepo the repository whose closed rows are drawn
 * @param options.recent how many recently closed rows are drawn
 * @param options.rows the rows named by `--row`
 * @param options.ask the GET of one path
 * @param options.render renders one page
 * @param options.lease takes the lease of the batch
 * @param options.now the time of the run
 * @param options.maxAgeMs the age a publication may reach before it is made again
 * @param options.minGapMs the least time between two publications that a moved head starts
 */
export async function runPublisher({ out, repos, trackerRepo, recent, rows, ask, render, lease, now, maxAgeMs, minGapMs = MIN_GAP_MS }: { out: string; repos: string[]; trackerRepo: string; recent: number; rows: number[]; ask: Ask; render: Render; lease: Lease; now: number; maxAgeMs: number; minGapMs?: number; }) {
  const held = readValidators(out);
  const { read, readFresh, reads } = conditionalReader({ held, ask, now });
  const since = now - MAP_WINDOW_DAYS * MS_PER_DAY;
  const drawn = () => wantedRowsOf({ trackerRepo, recent, rows, since, readFresh });
  try {
    return { ...(await publish({ out, repos, rows: drawn, readHead: headReader(read), render, lease, now, maxAgeMs, minGapMs })), reads };
  } finally {
    saveValidators({ out, held, now });
  }
}

/**
 * The rows a run draws: the most recently closed rows of the tracker, then each `--row` the list does not hold.
 *
 * @param options the run's inputs
 * @param options.trackerRepo the repository whose closed rows are read
 * @param options.recent how many recently closed rows are read
 * @param options.rows the rows named by `--row`
 * @param options.since the earliest closing time, in milliseconds
 * @param options.readFresh the fresh reader the closed-rows list is read with
 */
function wantedRowsOf({ trackerRepo, recent, rows, since, readFresh }: { trackerRepo: string; recent: number; rows: number[]; since: number; readFresh: ReturnType<typeof conditionalReader>["readFresh"]; }): WantedRow[] {
  const listed = recentClosedRows(trackerRepo, { count: recent, since }, readFresh);
  return [...listed, ...rows.filter((row) => !listed.some((one) => one.row === row)).map((row) => ({ row, input: null }))];
}

/**
 * One run: decide, take the `lease`, render, move into place, stamp. The lease is of the host's memory (HEY-249), one for the whole batch, so an idle tick takes none and a batch is never half published. Returns `{ ran: false }` when nothing moved and the stamp is fresh, or when the lease is put off; THROWS when a head cannot be read, a write fails, or any page failed.
 *
 * @param options the run's inputs
 * @param options.out the directory the pages are published into
 * @param options.repos the code repositories whose heads are read
 * @param options.rows the rows to draw, asked for once the run is decided
 * @param options.readHead reads the head of one repository
 * @param options.render renders one page
 * @param options.lease takes the lease of the batch
 * @param options.now the time of the run
 * @param options.maxAgeMs the age a publication may reach before it is made again
 * @param options.minGapMs the least time between two publications that a moved head starts
 */
export async function publish({ out, repos, rows: wantedRows, readHead, render, lease, now, maxAgeMs, minGapMs = MIN_GAP_MS }: { out: string; repos: string[]; rows: () => WantedRow[]; readHead: (repo: string) => string; render: Render; lease: Lease; now: number; maxAgeMs: number; minGapMs?: number; }): Promise<Published> {
  const heads = Object.fromEntries(repos.map((repo) => [repo, readHead(repo)]));
  const stamp = readStamp(out);
  const reason = whyRun({ heads, stamp, now, maxAgeMs, minGapMs });
  if (reason === null) return { ran: false, reason, pages: [], held: [] };
  const share = await lease();
  if ("putOff" in share) return { ran: false, reason, pages: [], held: [], putOff: share.putOff };
  return regenerateUnder(share, { out, rows: wantedRows, render: (page) => render(page, share), now, heads, stamp, reason });
}

/** The regeneration `run` under the lease `share`, which is given back however it ends. */
function regenerateUnder(share: Held, run: Regeneration): Published {
  try {
    return regenerate(run);
  } finally {
    share.close();
  }
}

type Regeneration = { out: string; rows: () => WantedRow[]; render: (page: Page) => void; now: number; heads: Record<string, string>; stamp: Stamp | null; reason: string; };

function regenerate(run: Regeneration) {
  const staging = stagingIn(run.out);
  try {
    return publishThrough(staging, run);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function stagingIn(out: string) {
  mkdirSync(out, { recursive: true });
  return mkdtempSync(join(out, ".staging-"));
}

function publishThrough(staging: string, { out, rows: wantedRows, render, now, heads, stamp, reason }: Regeneration) {
  const wanted = wantedRows();
  const held = new Set(wanted.filter((one) => pageStillHolds({ wanted: one, stamp, out, now })).map(({ row }) => row));
  const { pages, failed } = renderAll({ staging, rows: wanted.map(({ row }) => row), held, render });
  placePages({ staging, out, pages });
  writeThenPlace({ staging, out, file: "index.html", text: indexPage({ generatedAt: now, reason, heads, pages, failed }) });
  refuseFailedPages(pages.length, failed);
  writeThenPlace({ staging, out, file: STAMP_FILE, text: JSON.stringify({ at: now, heads, rows: rowsToStamp({ wanted, pages, stamp, now }) }) });
  return { ran: true, reason, pages: pages.map(({ file }) => file), held: pages.filter(({ held: inPlace }) => inPlace).map(({ file }) => file) };
}

function placePages({ staging, out, pages }: { staging: string; out: string; pages: { file: string; held: boolean; }[]; }) {
  for (const { file, held } of pages) if (!held) renameSync(join(staging, file), join(out, file));
  retire(out, pages.map(({ file }) => file));
}

function writeThenPlace({ staging, out, file, text }: { staging: string; out: string; file: string; text: string; }) {
  const staged = join(staging, file);
  writeFileSync(staged, text);
  renameSync(staged, join(out, file));
}

function refuseFailedPages(published: number, failed: string[]) {
  if (failed.length > 0) throw new Error(`${failed.length} of ${failed.length + published} pages were not regenerated (the others are published, no stamp is written so the next run retries):\n${failed.join("\n")}`);
}

/**
 * The rows a stamp remembers: each row page that is in place and has an input, with the time it was DRAWN (a held page keeps its old time, so the day's bound is on the drawing and not on the last look).
 *
 * @param options the stamp's inputs
 * @param options.wanted the row pages wanted this run
 * @param options.pages the pages of this run, and whether each one is still in place
 * @param options.stamp the stamp of the last complete publication
 * @param options.now the time of the run
 */
function rowsToStamp({ wanted, pages, stamp, now }: { wanted: WantedRow[]; pages: { file: string; held: boolean; }[]; stamp: Stamp | null; now: number; }): Record<string, DrawnRow> {
  const placed = new Map(pages.map(({ file, held }) => [file, held]));
  const kept = wanted.filter(({ row, input }) => input !== null && placed.has(`row-${row}.html`));
  return Object.fromEntries(kept.map(({ row, input }) => [row, { input: input as string, at: placed.get(`row-${row}.html`) ? (stamp?.rows[row] as DrawnRow).at : now }]));
}

/**
 * Row pages in `out` that this publication no longer draws, so the directory does not grow without bound.
 *
 * @param out the directory the pages are in
 * @param keep the names of the pages this publication draws
 */
function retire(out: string, keep: string[]) {
  for (const name of readdirSync(out)) if (ROW_PAGE.test(name) && !keep.includes(name)) rmSync(join(out, name));
}

/**
 * Render every page into `staging`; what succeeded is returned, what failed is returned apart, and NOTHING is thrown here so one broken row does not hold back the others. A row in `held` is not
 * rendered: its page is already in place, and it is listed as `held` so it is neither moved nor retired.
 *
 * @param options the staging directory, the rows and the pages already in place, and the renderer
 * @param options.staging the staging directory
 * @param options.rows the rows whose swimlanes are wanted
 * @param options.held the rows whose pages are already in place
 * @param options.render renders one page into the staging directory
 */
function renderAll({ staging, rows, held, render }: { staging: string; rows: number[]; held: Set<number>; render: (page: Page) => void; }) {
  const pages: { file: string; label: string; held: boolean; }[] = [];
  const failed: string[] = [];
  for (const { file, label, page } of pagesToRender(staging, rows)) {
    const outcome = renderOutcomeOf({ page, held, render });
    if (outcome.failure === null) pages.push({ file, label, held: outcome.held });
    else failed.push(`${file}: ${outcome.failure}`);
  }
  return { pages, failed };
}

function pagesToRender(staging: string, rows: number[]): { file: string; label: string; page: Page; }[] {
  return [{ file: MAP_PAGE, label: "Process map: merged rows, last seven days", page: { kind: "map", out: join(staging, MAP_PAGE) } },
    ...rows.map((row) => ({ file: `row-${row}.html`, label: `Swimlane: #${row}`, page: { kind: "row" as const, row, out: join(staging, `row-${row}.html`) } }))];
}

function renderOutcomeOf({ page, held, render }: { page: Page; held: Set<number>; render: (page: Page) => void; }): { held: boolean; failure: string | null; } {
  if (page.row !== undefined && held.has(page.row)) return { held: true, failure: null };
  return { held: false, failure: renderFailureOf(page, render) };
}

function renderFailureOf(page: Page, render: (page: Page) => void): string | null {
  try {
    renderWritten(page, render);
    return null;
  } catch (cause) {
    return String((cause as Error).message).split("\n")[0];
  }
}
function renderWritten(page: Page, render: (page: Page) => void) {
  render(page);
  if (!written(page.out)) throw new Error("the renderer returned without writing the page");
}

/**
 * Whether the page already in `out` still says what a fresh render would: the SAME input as when it was drawn, drawn under a day ago, and on disk and not empty. Every doubt is a render.
 *
 * @param options the page's inputs
 * @param options.wanted the row the page is of, and the input it was drawn from (`null` when unknown)
 * @param options.stamp the stamp of the last complete publication
 * @param options.out the directory the pages are in
 * @param options.now the time of the run
 */
export function pageStillHolds({ wanted: { row, input }, stamp, out, now }: { wanted: WantedRow; stamp: Stamp | null; out: string; now: number; }) {
  const drawn = stamp?.rows[row];
  return input !== null && drawn !== undefined && drawn.input === input && now - drawn.at >= 0 && now - drawn.at < ROW_PAGE_MAX_AGE_MS && written(join(out, `row-${row}.html`));
}

const indexItem = ({ file, label }: { file: string; label: string }) => `<li><a href="${esc(file)}">${esc(label)}</a></li>`;
const indexHead = ([repo, sha]: [string, string]) => `<li>${esc(repo)} <code>${esc(sha.slice(0, 9))}</code></li>`;

export function indexPage({ generatedAt, reason, heads, pages, failed }: { generatedAt: number; reason: string; heads: Record<string, string>; pages: { file: string; label: string; }[]; failed: string[]; }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Trace pages</title></head>
<body><h1>Trace pages</h1>
<p>Regenerated ${esc(new Date(generatedAt).toISOString())} because ${esc(reason)}.</p>
<ul>${pages.map(indexItem).join("")}</ul>
${failed.length > 0 ? `<h2>Not regenerated</h2><ul>${failed.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : ""}
<h2>Read at</h2><ul>${Object.entries(heads).map(indexHead).join("")}</ul>
</body></html>
`;
}

/**
 * WHY a run must regenerate, or `null` when it must not. A moved head names the repository, so a log line says which merge started it.
 * A MOVED HEAD WAITS OUT `minGapMs` SINCE THE LAST PUBLICATION (A11-514). A regeneration re-reads the whole trace store (1.6 GB on 2026-12-05), and with nine repositories merging all day
 * it ran 470 times in one day. The pages are read by a person, so a merge reaches them within the gap rather than within one tick.
 *
 * @param options the head of each repository, the stamp, and the times of the run
 * @param options.heads the head of each repository, by repository
 * @param options.stamp the stamp of the last complete publication, or `null` when there is none
 * @param options.now the time of the run
 * @param options.maxAgeMs the age a publication may reach before it is made again
 * @param options.minGapMs the least time between two publications that a moved head starts
 */
export function whyRun({ heads, stamp, now, maxAgeMs, minGapMs = MIN_GAP_MS }: { heads: Record<string, string>; stamp: Stamp | null; now: number; maxAgeMs: number; minGapMs?: number; }): string | null {
  if (stamp === null) return "no earlier publication is stamped";
  const moved = Object.keys(heads).filter((repo) => stamp.heads[repo] !== heads[repo]);
  if (moved.length > 0 && now - stamp.at >= minGapMs) return `main moved in ${moved.join(", ")}`;
  if (now - stamp.at >= maxAgeMs) return `the last publication is ${Math.round((now - stamp.at) / MS_PER_MINUTE)} minutes old (at most ${Math.round(maxAgeMs / MS_PER_MINUTE)})`;
  return null;
}

/**
 * The stamp of the last COMPLETE publication. Absent is `null`; unreadable is also `null`, on purpose: the safe direction of "I cannot tell" is to regenerate.
 *
 * @param out the directory the pages are published into
 */
export function readStamp(out: string): Stamp | null {
  const path = join(out, STAMP_FILE);
  if (!existsSync(path)) return null;
  return parseStamp(path);
}

function parseStamp(path: string): Stamp | null {
  try {
    const stamp = JSON.parse(readFileSync(path, "utf8"));
    return Number.isFinite(stamp.at) && typeof stamp.heads === "object" && stamp.heads !== null ? { at: stamp.at, heads: stamp.heads, rows: stampedRows(stamp.rows) } : null;
  } catch (cause) {
    console.error(`publish: ${path} is unreadable (${(cause as Error).message}); regenerating`);
    return null;
  }
}

export function parseArgs(argv: string[]): { out: string; maxAgeMs: number; recent: number; rows: number[]; calls: number; } {
  const flags: Record<string, string[]> = {};
  for (let index = 0; index < argv.length; index += 2) (flags[argv[index].replace(/^--/, "")] ??= []).push(argv[index + 1]);
  refuseStrayFlags(flags);
  return {
    out: flags.out?.[0] ?? defaultOut(),
    maxAgeMs: wholeFlag(flags, "max-age-minutes", DEFAULT_MAX_AGE_MINUTES) * MS_PER_MINUTE,
    recent: wholeFlag(flags, "recent", DEFAULT_RECENT_ROWS),
    rows: (flags.row ?? []).map(Number).filter((row) => Number.isInteger(row) && row > 0),
    calls: wholeFlag(flags, "calls", DEFAULT_MAP_CALLS),
  };
}

function refuseStrayFlags(flags: Record<string, string[]>) {
  const known = ["out", "max-age-minutes", "recent", "row", "calls"];
  const stray = Object.keys(flags).filter((name) => !known.includes(name));
  if (stray.length > 0) throw new Error(`unknown flag --${stray[0]}. usage: publish [--out <dir>] [--max-age-minutes <n>] [--recent <n>] [--row <n>]... [--calls <n>]`);
}

function wholeFlag(flags: Record<string, string[]>, name: string, fallback: number): number {
  const value = flags[name] === undefined ? fallback : Number(flags[name][0]);
  if (!Number.isInteger(value) || value < 0) throw new Error(`--${name} must be a whole number (got ${flags[name]?.[0]})`);
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
