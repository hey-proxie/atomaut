#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: snapshot every Project item before any board-mutating call, so a bad mutation is recoverable
/**
 * Importing this file from a test costs a token the acceptance job cannot meet, so the pure parts live in `board-snapshot-scope.ts`, which must not import constants from here: they would carry this file's token into its closure. The CLI at the bottom takes no flags, because it only ever takes a snapshot and never mutates.
 */
import { statusContradictions, statusCensus, vocabularyDrift } from "./board-status-health.ts";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project-identity.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import { READY_LABEL } from "./claims/claim-labels.ts";
import { readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import { PROJECT_OWNER, PROJECT_NUMBER, SNAPSHOT_DIR, snapshotStamp, graphqlErrors, describeGraphqlErrors,
  graphqlErrorFromFailedRun, persistSnapshot, touchedIssues, snapshotRoute, withScopedSnapshot, forgetScopedSnapshots,
  scopedStatusOf, readUnlessProjectUnreadable,
  readTouchedItems }
  from "./board-snapshot-scope.ts";

export { PROJECT_OWNER, PROJECT_NUMBER, SNAPSHOT_DIR, snapshotStamp } from "./board-snapshot-scope.ts";

/**
 * The snapshot covers the board before the first mutation of this process, and the bound keeps that precise: after five minutes the next mutation takes a fresh sweep, so the record is never more than five minutes older than the change it covers. A sweep per mutation was the largest GraphQL cost in the claim path.
 */
export const SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;

/** The snapshot this process has already taken. */
let processSnapshot: { path: string; takenAt: Date; } | null = null;

const defaultRun: RowsRun = (args) => rows().runnerWith({})(args);

export type BoardItem = import("./board-snapshot-scope.ts").BoardItem;

/**
 * Reads issue N's Status through the same request and validity rule as `withBoardSnapshot`'s scoped route, so the move that follows reuses this read. It throws when the read fails, so `settleClosedStatus` refuses with the cause.
 *
 * @param issueNumber the issue whose Status is read
 * @param deps the seams, all optional
 * @param deps.run runs a `gh` request and returns its output
 * @param deps.log writes one log line
 * @param deps.exists says whether a path is on disk
 * @param deps.writeFile writes the snapshot file
 * @param deps.mkdir creates the snapshot directory
 * @param deps.now returns the current time
 * @returns the issue's Status name, or null
 */
export function scopedStatus(issueNumber: number, deps: {
    run?: typeof defaultRun; log?: (line: string) => void; exists?: (path: string) => boolean;
    writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
} = {}): string | null {
  const { run = defaultRun, log = (line) => process.stderr.write(`${line}\n`), exists = existsSync, writeFile, mkdir,
    now = () => new Date() } = deps;
  const at = now();
  return scopedStatusOf(issueNumber, { request: run, log, at, now,
    maxAgeMs: SNAPSHOT_MAX_AGE_MS, stillValid: snapshotStillValid(at, exists), writeFile, mkdir });
}

/**
 * A held snapshot licenses reuse while its file is still on disk and inside the bound. It re-reads the disk rather than trusting a remembered path: `runs/` is gitignored, so `git clean -xdf` removes it too, and trusting the path would move the guarantee from mutation time to sweep time.
 * Shared by `withBoardSnapshot` and `scopedStatus`, so a move can reuse the read `scopedStatus` makes.
 *
 * @param at the time the check is made
 * @param exists says whether a path is on disk
 */
function snapshotStillValid(at: Date, exists: (path: string) => boolean): (snapshot: { path: string; takenAt: Date; } | null | undefined) => boolean {
  return (snapshot) => snapshot !== null && snapshot !== undefined && exists(snapshot.path)
    && at.getTime() - snapshot.takenAt.getTime() < SNAPSHOT_MAX_AGE_MS;
}

/**
 * Wraps a board-mutating call so it runs only once a real snapshot has been written. Every board mutation goes through this wrapper: `mutate` is never invoked if the snapshot write throws, and a mutation that bypasses it loses that guarantee.
 * A single-select option update that omits an existing option's id drops every item's Status, and a mutation named like a field update can rewrite its siblings, so the snapshot must exist before any such call.
 * A mutation that names the issues it touches snapshots only those items, because a full sweep before each one-item edit exhausted the account's GraphQL budget; the full sweep stays for unscoped calls. A sweep refused because the token cannot read the Project is refused once per process.
 * The one `gh` call the scoped half needs is made here, so `board-snapshot-scope.ts` never names `gh`.
 *
 * @template T
 * @param mutate the actual board-mutating call
 * @param deps the seams and options for the snapshot
 * @param deps.run runs a `gh` request and returns its output
 * @param deps.fetchReady lists the open ready issue numbers
 * @param deps.writeFile writes the snapshot file
 * @param deps.mkdir creates the snapshot directory
 * @param deps.now returns the current time
 * @param deps.log writes one log line
 * @param deps.exists says whether a path is on disk
 * @param deps.excludeIssueNumber the issue whose own Status this call is fixing, or null; set by that caller and not interpreted here
 * @param deps.touches the issue number(s) `mutate` changes, or absent for a full sweep; an empty or non-integer value refuses, since a mutation cannot touch nothing
 * @returns whatever `mutate` returns
 */
export function withBoardSnapshot<T>(mutate: () => T, deps: {
    run?: typeof defaultRun; fetchReady?: typeof fetchReadyIssueNumbers;
    writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
    log?: (line: string) => void; exists?: (path: string) => boolean;
    excludeIssueNumber?: number | null; touches?: number | number[];
} = {}): T {
  const { log = (line) => process.stdout.write(`${line}\n`), exists = existsSync, touches, ...snapshotDeps } = deps;
  const issues = touchedIssues(touches);
  const now = snapshotDeps.now ?? (() => new Date());
  const at = now();
  const stillValid = snapshotStillValid(at, exists);
  const held = processSnapshot;
  const route = snapshotRoute({ touchedIssues: issues, fullSnapshotValid: held !== null && stillValid(held) });
  if (route === "reuse-full") {
    const reused = (held as { path: string, takenAt: Date });
    log(`board-snapshot: reusing ${reused.path}, taken ${describeAge(at, reused.takenAt)} before this `
      + "mutation -- one sweep per process (#852)");
    return mutate();
  }
  if (route === "scoped") {
    const { run = defaultRun, writeFile, mkdir } = snapshotDeps;
    return withScopedSnapshot(mutate, (issues as number[]), { request: run, log, at,
      now, maxAgeMs: SNAPSHOT_MAX_AGE_MS, stillValid, writeFile, mkdir });
  }
  const path = readUnlessProjectUnreadable(() => writeBoardSnapshot({ ...snapshotDeps, now }), "the board");
  processSnapshot = { path, takenAt: at };
  log(`board-snapshot: wrote ${path} before mutating`);
  return mutate();
}

/**
 * Every OPEN issue carrying `ready`, the independent population the floor in `fetchBoardItems` checks the snapshot against. It is read as a plain top-level connection, never nested inside another, because only a connection sharing a budget with sibling rows in the same request is narrowed; a search would spend the installation's own allowance instead.
 * Returning exactly `limit` rows is indistinguishable from a truncated result, so that is refused rather than reported as complete.
 *
 * @param deps the seams and the read's limit
 * @param deps.run runs a `gh` request and returns its output
 * @param deps.limit the most rows the read may return
 * @returns the issue numbers
 */
export function fetchReadyIssueNumbers({ run = defaultRun, limit = 500 }: { run?: typeof defaultRun; limit?: number; } = {}): number[] {
  let parsed: unknown[];
  try {
    parsed = readRowsByLabel({ label: READY_LABEL, state: "OPEN", select: "number", repo: REPO, run });
  } catch (cause) {
    throw new Error(`board-snapshot: could not list open ${READY_LABEL} issues from ${REPO} -- refusing `
      + `to guess whether the snapshot's Status coverage is complete. `
      + `${(cause as Error).message}`, { cause });
  }
  if (parsed.length >= limit) {
    throw new Error(`board-snapshot: gh returned exactly the requested limit (${limit}) of open `
      + `${READY_LABEL} issues -- indistinguishable from a truncated result, refusing to check the `
      + `snapshot's Status coverage against a partial population. Raise the limit.`);
  }
  return parsed.map((entry: unknown, position: number) => {
    const number = (entry as { number?: unknown })?.number;
    if (typeof number !== "number") {
      throw new Error(`board-snapshot: ${READY_LABEL}-issue list entry ${position} has no number -- refusing `
        + `to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
    }
    return number;
  });
}

/**
 * Fetches every board item and writes it to `<primary checkout>/runs/board-snapshots/<stamp>.json`, returning the path, which callers print: an unprinted backup is one nobody can find under pressure.
 * It throws, rather than swallowing, if the fetch or the write fails, because a caller who cannot get a real snapshot must not proceed to the mutation it protects.
 * `runs/` is gitignored because a snapshot is a recovery artefact, not history: the tracker itself is the record.
 *
 * @param deps the seams, all optional
 * @param deps.run runs a `gh` request and returns its output
 * @param deps.fetchReady lists the open ready issue numbers
 * @param deps.writeFile writes the snapshot file
 * @param deps.mkdir creates the snapshot directory
 * @param deps.now returns the time the snapshot is taken
 * @param deps.excludeIssueNumber the issue whose own Status this call is fixing, kept out of the floor, or null
 * @returns the path written
 */
export function writeBoardSnapshot({
  run = defaultRun,
  fetchReady = fetchReadyIssueNumbers,
  writeFile = (path, data) => writeFileSync(path, data, "utf8"),
  mkdir = (path) => mkdirSync(path, { recursive: true }),
  now = () => new Date(),
  excludeIssueNumber = null,
}: {
        run?: typeof defaultRun; fetchReady?: typeof fetchReadyIssueNumbers;
        writeFile?: (path: string, data: string) => void;
        mkdir?: (path: string) => void; now?: () => Date; excludeIssueNumber?: number | null;
    } = {}): string {
  const items = fetchBoardItems({ run, fetchReady, excludeIssueNumber });
  const takenAt = now();
  const path = `${SNAPSHOT_DIR}/${snapshotStamp(takenAt)}.json`;
  const snapshot = {
    takenAt: takenAt.toISOString(),
    takenBefore: "the first board mutation of this process; later mutations within "
      + `${SNAPSHOT_MAX_AGE_MS / 1000}s reuse this snapshot rather than taking their own (#852)`,
    project: { owner: PROJECT_OWNER, number: PROJECT_NUMBER },
    items,
  };
  persistSnapshot(path, snapshot, { writeFile, mkdir });
  return path;
}

/**
 * Every item currently on the board, paginated. It throws if `gh` fails or answers with a shape it does not recognise, because a partial or empty list would let a snapshot claim completeness it did not earn.
 * A GraphQL error is read from the failed process's stdout, since `gh`'s own exit message never carries the API's answer and the same message fits a missing permission, a wrong project number or a rejected query.
 * A ready row that comes back with no Status is refused: `fieldValues` is nested in `items`, which GitHub can narrow to a shared budget without reporting it, so only an independent population can catch a truncated read. The refusal names the cause it found, since a ready row absent from the pages is either off the board or not yet indexed.
 * Status contradictions are reported rather than refused, because a refusal would brick every snapshot and row-filing until somebody repaired the board by hand. Every page carries the same Status option list, so the first one that answers is the answer.
 *
 * @param deps the seams, all optional
 * @param deps.run runs a `gh` request and returns its output
 * @param deps.fetchReady lists the open ready issue numbers
 * @param deps.readTouched the per-issue read, injected so a test never reaches the real `gh`
 * @param deps.excludeIssueNumber the issue whose own Status is being set, kept out of the floor, or null
 * @returns the board's items
 */
export function fetchBoardItems({ run = defaultRun, fetchReady = fetchReadyIssueNumbers,
  readTouched = readTouchedItems, excludeIssueNumber = null }: {
        run?: typeof defaultRun; fetchReady?: typeof fetchReadyIssueNumbers;
        readTouched?: typeof readTouchedItems; excludeIssueNumber?: number | null;
    } = {}): BoardItem[] {
  const items: BoardItem[] = [];
  let statusOptions: string[] | null = null;
  let cursor: string | null = null;
  for (;;) {
    let raw;
    try {
      raw = rows().boardItemsPageOf({ owner: PROJECT_OWNER, number: PROJECT_NUMBER, cursor, run });
    } catch (cause) {
      const graphqlDetail = graphqlErrorFromFailedRun(cause);
      throw new Error(`board-snapshot: could not read Project ${PROJECT_NUMBER} items -- refusing to `
        + `snapshot a partial board. ${graphqlDetail ?? (cause as Error).message}`, { cause });
    }
    const page = parsePage(raw);
    items.push(...page.items);
    statusOptions ??= page.statusOptions;
    if (!page.hasNextPage) break;
    cursor = page.endCursor;
  }
  reportVocabularyDrift(statusOptions);
  refuseUnaccountedReadyRows(items, fetchReady({ run }), { run, readTouched, excludeIssueNumber });
  const contradictions = statusContradictions(items);
  const { closedButLive, openButDone, closedUnboarded } = contradictions;
  if (closedButLive.length > 0 || openButDone.length > 0 || closedUnboarded.length > 0) {
    process.stderr.write(`board-snapshot: ${closedButLive.length} CLOSED row(s) advertise `
      + `a live Status, ${openButDone.length} OPEN row(s) advertise Done, and ${closedUnboarded.length} `
      + `CLOSED row(s) carry NO Status at all. A closed row at a live column is finished work a session `
      + `reading the board will take as available; a closed row with no Status is invisible to a check `
      + `that reads Statuses, which is why it is counted separately (#1228).\n`
      + `${statusCensus(items)}\n`);
  }
  return items;
}

/**
 * Runs the floor and its classification, so `fetchBoardItems` reads as its narrative. The discriminating read happens only when there is something to discriminate, so a clean snapshot costs the same calls as before.
 *
 * @param items the board's items as the page returned them
 * @param readyNumbers the numbers the ready query returned
 * @param deps the discriminating read's seams
 * @param deps.run how an absent ready row's issue is read
 * @param deps.readTouched how a touched issue is read
 * @param deps.excludeIssueNumber the issue number kept out of the floor
 */
function refuseUnaccountedReadyRows(items: BoardItem[], readyNumbers: number[], { run, readTouched, excludeIssueNumber }: {
        run: typeof defaultRun; readTouched: typeof readTouchedItems;
        excludeIssueNumber: number | null;
    }) {
  const { absentFromItems, boardedWithoutStatus } =
    readyRowsMissingStatus(items, readyNumbers, excludeIssueNumber);
  const refusal = missingStatusRefusal({
    ...classifyAbsentReadyRows(absentFromItems, { request: run, readTouched }),
    boardedWithoutStatus,
  });
  if (refusal !== null) throw new Error(refusal);
}

/**
 * The floor's population check: a ready row absent from the items connection, or present with no Status. `fieldValues` carries no `totalCount`, so nothing inside one response can prove GitHub did not narrow it to fit a budget shared with the other items in the page; only an independently derived population can catch that.
 * A row's own Status-setting call passes its issue as `excludeIssueNumber`, because that row is the reason the call exists, not evidence of neglect; only that one issue is excluded, never a class.
 * The two causes come back separately: only a row present with no Status is evidence about `fieldValues`, and `classifyAbsentReadyRows` decides which of the absent ones are off the board.
 *
 * @param items the board's items
 * @param readyIssueNumbers the open ready issue numbers
 * @param excludeIssueNumber the issue whose own Status this call is fixing, or null to exclude nothing
 * @returns `absentFromItems` is every ready row the items connection did not carry; `boardedWithoutStatus` is every ready row it carried with no Status
 */
export function readyRowsMissingStatus(items: BoardItem[], readyIssueNumbers: number[], excludeIssueNumber: number | null = null): { absentFromItems: number[]; boardedWithoutStatus: number[]; } {
  const statusByNumber = new Map(
    items.filter((i) => i.number !== null).map((i) => [i.number, i.status]));
  const absentFromItems: number[] = [];
  const boardedWithoutStatus: number[] = [];
  for (const issueNumber of readyIssueNumbers) {
    if (issueNumber === excludeIssueNumber) continue;
    if (!statusByNumber.has(issueNumber)) absentFromItems.push(issueNumber);
    else if ((statusByNumber.get(issueNumber) ?? null) === null) boardedWithoutStatus.push(issueNumber);
  }
  return { absentFromItems, boardedWithoutStatus };
}

/**
 * One request per absent row, and only on the refusal path, so a clean snapshot costs nothing. `readTouchedItems` is the same per-issue read a scoped mutation already makes, so there is no second way of asking. It names the Project in its request, so an item on some other project cannot fool it, and it refuses a list shorter than its own `totalCount` rather than reading it as off the board.
 * A failed read is `undecided`, loudly, never one arm or the other, and both arms still refuse: the read only says which cause to name.
 *
 * @param absentFromItems the ready rows the items connection did not carry
 * @param deps the discriminating read
 * @param deps.request runs a `gh` request and returns its output
 * @param deps.readTouched the per-issue read
 * @returns the rows off the board, the rows on the board but not yet enumerated, and the rows the read could not decide, with the reason it failed
 */
export function classifyAbsentReadyRows(absentFromItems: number[], { request, readTouched = readTouchedItems }: { request: (args: string[]) => string; readTouched?: typeof readTouchedItems; }): {
    offBoard: number[]; boardedButNotEnumerated: number[]; undecided: number[];
    undecidedReason: string | null;
} {
  const none = { offBoard: [], boardedButNotEnumerated: [], undecided: [], undecidedReason: null };
  if (absentFromItems.length === 0) return none;
  try {
    const { items, notOnBoard } = readTouched(absentFromItems, { request });
    return {
      ...none,
      offBoard: notOnBoard,
      boardedButNotEnumerated: (items.map((i) => i.number).filter((n) => n !== null) as number[]),
    };
  } catch (cause) {
    return { ...none, undecided: absentFromItems, undecidedReason: (cause as Error).message };
  }
}

/**
 * The refusal, one line per cause, or null when every ready row is accounted for. It names each cause it actually found and no cause it did not: one sentence covering three populations once read as reassurance over the one that was a real board defect.
 *
 * @param found the ready rows each cause accounts for
 * @param found.offBoard rows with no item on the Project at all
 * @param found.boardedButNotEnumerated rows on the Project that the items connection did not yet enumerate
 * @param found.boardedWithoutStatus rows the items connection carried with no Status
 * @param found.undecided rows the discriminating read could not classify
 * @param found.undecidedReason why that read failed, or null
 * @returns the refusal text, or null
 */
export function missingStatusRefusal({ offBoard, boardedButNotEnumerated, boardedWithoutStatus, undecided,
  undecidedReason }: {
        offBoard: number[]; boardedButNotEnumerated: number[]; boardedWithoutStatus: number[];
        undecided: number[]; undecidedReason: string | null;
    }): string | null {
  const total = offBoard.length + boardedButNotEnumerated.length + boardedWithoutStatus.length
    + undecided.length;
  if (total === 0) return null;
  const lines = [`board-snapshot: ${total} open ${READY_LABEL} row(s) are not accounted for by this `
    + "snapshot -- refusing to report it as complete."];
  if (offBoard.length > 0) {
    lines.push(`  OFF THE BOARD -- THE BOARD IS WRONG, NOT THIS READ: ${numberList(offBoard)} have no item `
      + `on Project ${PROJECT_NUMBER} at all, so every board read has been blind to them for as long as `
      + "they have existed. Repair is on the BOARD (#2157).");
  }
  if (boardedButNotEnumerated.length > 0) {
    lines.push(`  ON THE BOARD, NOT YET IN THIS QUERY'S PAGES -- THE READ IS SHORT: `
      + `${numberList(boardedButNotEnumerated)} are items on Project ${PROJECT_NUMBER} by their own `
      + "per-issue read, and GitHub's project index had not enumerated them here yet (#2157: measured at "
      + "about 25 minutes behind the write, variable). Nothing to repair -- read again.");
  }
  if (boardedWithoutStatus.length > 0) {
    lines.push(`  IN THIS READ WITH NO STATUS -- THE READ IS SHORT: ${numberList(boardedWithoutStatus)} `
      + "came back as items with no Status (#747: fieldValues has no totalCount to check itself, so this "
      + "is read against an independent population instead).");
  }
  if (undecided.length > 0) {
    lines.push(`  CANNOT TELL off-board from short-read: ${numberList(undecided)} are absent from this `
      + `read and the per-issue read that would say which was refused -- ${undecidedReason}`);
  }
  return lines.join("\n");
}

function numberList(numbers: number[]) {
  return `#${numbers.join(", #")}`;
}

/**
 * Reports, never refuses, when the board cannot accept a name this code writes: a refusal would brick every claim and every filing until a human repaired the board, so the guard would be removed rather than obeyed. It is here rather than in the suite because CI's token cannot read the Project, and a check that cannot see its subject reports clean forever.
 *
 * @param offered the Status option names the board offers, or null when no page carried the field, which is reported apart from a drifted board
 */
function reportVocabularyDrift(offered: string[] | null) {
  if (offered === null) {
    process.stderr.write("board-snapshot: the Status field's option list did not come back on any page, "
      + "so the vocabulary drift check DID NOT RUN (#1996). This is a short read, not a clean board.\n");
    return;
  }
  const { missing } = vocabularyDrift(offered);
  if (missing.length === 0) return;
  process.stderr.write(`board-snapshot: the Project's Status field does NOT offer `
    + `${missing.map((m) => `"${m}"`).join(", ")}, which this code WRITES -- every such move is refused and `
    + `the row is left at whatever Status it had (#1996: measured 2026-09-22 with no "Done" on the board at `
    + `all, and 121 closed rows stranded at a live Status). The board offers: ${offered.join(", ")}. `
    + `Repair is on the BOARD -- add the option to the Status field -- not here.\n`);
}

/**
 * One page of `gh api graphql`'s response, parsed into `BoardItem[]` plus pagination state. It throws on any shape it does not recognise, because a snapshot that silently records fewer items than the board holds looks complete.
 * `errors` is checked before `data` even on an exit-0 answer, because GraphQL can return data and errors together, with null nodes where the token could count an item but not read it, and that would read as an empty board.
 * A draft item has `content: null` and is recorded with `number: null` rather than dropped, since a snapshot that drops rows is the defect this file exists to prevent. A draft's state is null, never defaulted to OPEN, because `statusContradictions` treats an unknown state as neither offender rather than guessing.
 *
 * @param raw the page's raw text from `gh api graphql`
 * @returns the items, the Status option names (null when the page lacks the field), and the pagination state
 */
function parsePage(raw: string): {
    items: BoardItem[]; statusOptions: string[] | null; hasNextPage: boolean;
    endCursor: string | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new Error(`board-snapshot: gh's response was not JSON -- refusing to guess. `
      + `First 200 chars: ${raw.slice(0, 200)}`, { cause });
  }
  const errors = graphqlErrors(parsed);
  if (errors) {
    throw new Error(`board-snapshot: GraphQL returned an error alongside its response -- refusing to `
      + `treat a partial answer as complete, even though the request otherwise succeeded. `
      + `${describeGraphqlErrors(errors)}`);
  }
  const itemsNode = (parsed as any)?.data?.organization?.projectV2?.items;
  if (!itemsNode || !Array.isArray(itemsNode.nodes) || !itemsNode.pageInfo) {
    throw new Error(`board-snapshot: gh's response did not have the shape data.organization.projectV2.items -- `
      + `refusing to guess. Got: ${JSON.stringify(parsed).slice(0, 300)}`);
  }
  const items = itemsNode.nodes.map((node: unknown, index: number) => {
    const item = (node as any);
    if (typeof item?.id !== "string") {
      throw new Error(`board-snapshot: item ${index} has no id -- refusing to guess. `
        + `Got: ${JSON.stringify(node).slice(0, 300)}`);
    }
    const statusValue = Array.isArray(item.fieldValues?.nodes)
      ? item.fieldValues.nodes.find((v: any) => v?.field?.name === "Status")
      : undefined;
    return {
      itemId: item.id,
      number: typeof item.content?.number === "number" ? item.content.number : null,
      title: typeof item.content?.title === "string" ? item.content.title : null,
      status: typeof statusValue?.name === "string" ? statusValue.name : null,
      state: typeof item.content?.state === "string" ? item.content.state : null,
    };
  });
  return {
    items,
    statusOptions: statusOptionNames(parsed),
    hasNextPage: itemsNode.pageInfo.hasNextPage === true,
    endCursor: typeof itemsNode.pageInfo.endCursor === "string" ? itemsNode.pageInfo.endCursor : null,
  };
}

/**
 * The live `Status` option names off one page, or null when the page did not carry the field. It returns null rather than an empty list, so a response that never contained the options is not reported as a board that lost its whole vocabulary.
 * It is its own function because the complexity gate holds `parsePage` at its limit.
 *
 * @param parsed the whole parsed GraphQL response
 * @returns the option names, or null when the response has no options list
 */
function statusOptionNames(parsed: unknown): string[] | null {
  const options = (parsed as any)?.data?.organization?.projectV2?.field?.options;
  if (!Array.isArray(options)) return null;
  return options.map((o: any) => o?.name).filter((n: unknown) => typeof n === "string");
}

/**
 * How long ago, in the words the log line needs. Ages under a second are in milliseconds, because rounding two quick mutations to `0s` reads as no time passed, and the age is the field a reader checks against the change it covers.
 *
 * @param at the current time
 * @param takenAt when the snapshot was taken
 * @returns the age
 */
function describeAge(at: Date, takenAt: Date) {
  const ms = at.getTime() - takenAt.getTime();
  return ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`;
}

/**
 * Forgets the process's snapshot. For tests only: module state that survives between cases is how one test's arrangement becomes another's silent precondition.
 */
export function forgetProcessSnapshot() {
  processSnapshot = null;
  forgetScopedSnapshots();
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/board-snapshot.ts" });
  try {
    const path = writeBoardSnapshot();
    process.stdout.write(`wrote ${path}\n`);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 1;
  }
}
