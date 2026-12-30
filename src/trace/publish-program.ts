/**
 * a11ign/a11ign#3515: the trace pages, regenerated after each merge and at least hourly, into ONE directory that `tailscale serve` publishes to the tailnet and
 * nowhere else (the chairman's order on #3494, 2026-10-04: "regenerates both pages after each merge into a directory on the agents host ... nothing goes public").
 *
 *   node src/trace/publish.ts [--out <dir>] [--max-age-minutes <n>] [--recent <n>] [--row <n>]... [--calls <n>]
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
import { rmSync } from "node:fs";

import { conditionalReader, ghAsk, headReader, readValidators, saveValidators } from "./github-reads/conditional-github-reads.ts";
import { recentClosedRows } from "./github-reads/recent-closed-rows.ts";
import type { WantedRow } from "./github-reads/recent-closed-rows.types.ts";
import type { CodeRepository, Published, PublishedRun, PublishInputs, Regeneration, RunInputs, SayOptions, WantedRowsInput } from "./publish.types.ts";
import { parseArguments } from "./publish-program/arguments.ts";
import { indexPage } from "./publish-program/index-page.ts";
import { placePages, stagingIn, writeThenPlace } from "./publish-program/page-files.ts";
import { refuseFailedPages, renderAll } from "./publish-program/render-pages.ts";
import { readStamp, rowsToStamp, STAMP_FILE } from "./publish-program/stamp.ts";
import { MAP_WINDOW_DAYS, traceRenderer } from "./publish-program/trace-renderer.ts";
import { MIN_GAP_MS, pageStillHolds, whyRun } from "./publish-program/what-is-due.ts";
import { leaseTrace } from "./reports/memory-share.ts";
import type { Held } from "./reports/memory-share.types.ts";
import { MS_PER_DAY, MS_PER_MINUTE } from "./trace-time.ts";

const lease = () => leaseTrace("trace-publish");

export async function main() {
  const { out, maxAgeMs, recent, rows, calls } = parseArguments(process.argv.slice(2));
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const declaration = homeProjectDeclaration();
  const repos = [...new Set(declaration.code.map((entry: CodeRepository) => entry.repo))];
  const now = Date.now();
  const result = await runPublisher({ out, repos, trackerRepo: declaration.tracker[0].repo, recent, rows, ask: ghAsk, render: traceRenderer({ calls, now }), lease, now, maxAgeMs });
  console.log(saidOf(result, { out, maxAgeMs }));
}

/** The one line a run prints of its `result`: what it published into `out`, or why not, where `maxAgeMs` is the age a publication may reach. */
function saidOf(result: PublishedRun, { out, maxAgeMs }: SayOptions): string {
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
export async function runPublisher({ out, repos, trackerRepo, recent, rows, ask, render, lease, now, maxAgeMs, minGapMs = MIN_GAP_MS }: RunInputs) {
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
function wantedRowsOf({ trackerRepo, recent, rows, since, readFresh }: WantedRowsInput): WantedRow[] {
  const listed = recentClosedRows(trackerRepo, { count: recent, since }, readFresh);
  return [...listed, ...rows.filter((row) => listed.every((one) => one.row !== row)).map((row) => ({ row, input: null }))];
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
export async function publish({ out, repos, rows: wantedRows, readHead, render, lease, now, maxAgeMs, minGapMs = MIN_GAP_MS }: PublishInputs): Promise<Published> {
  const heads = Object.fromEntries(repos.map((repository) => [repository, readHead(repository)]));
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

function regenerate(run: Regeneration) {
  const staging = stagingIn(run.out);
  try {
    return publishThrough(staging, run);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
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
