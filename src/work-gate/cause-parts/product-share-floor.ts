/**
 * The product share of engineer starts (#3820, #3929, #4399): the floor the offer holds the engineer pool to, the starts memory it is read from, and the line the gate
 * prints when the shelf is empty. `rows-offer.ts` orders the rows and re-exports these names.
 */
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { subjectRef } from "../../review/review-attribution.ts";
import { declaredRegionFiles, regionCovers, splitRegionEntry } from "../../specs/region-paths.ts";
import { homeProjectDeclaration, toolRepositoryIn } from "../../project/project-config.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { PRIORITY_LABEL, REVIEWER_STATE_DIR, isChairmanRow, labelsOf, laneOwnerOf } from "../vocabulary.ts";

/**
 * #4524: a row the offer may not hold to the product-share floor -- the chairman's, or `priority`'s.
 * @param row the row on offer
 * @param chairmanRows the verified chairman rows, when known
 * @param emergencyRows the rows whose emergency is honoured this tick, when known
 */
const exemptFromFloor = (row: any, chairmanRows: ReadonlySet<number> | undefined, emergencyRows?: ReadonlySet<number>) => isChairmanRow(row, chairmanRows) || isChairmanRow(row, emergencyRows) || labelsOf(row).includes(PRIORITY_LABEL);

/** The window and the floor, one line each: the chairman's numbers (6 of 10), which this mechanism does not choose. */
export const PRODUCT_SHARE_WINDOW = 10;

export const PRODUCT_SHARE_FLOOR = 6;

/** The starts memory beside `claim-refusals.json`: `{ "<row>": { at, kind } }`, the newest `PRODUCT_SHARE_WINDOW` only. */
export const ENGINEER_STARTS_FILE = "engineer-starts.json";

/**
 * #3929: the last `NO PRODUCT ROW OFFERABLE` line printed, `{ line, at }`, beside `engineer-starts.json`. The line carries nothing on the 2nd..Nth tick it
 * did not carry on the 1st (the share moves when an engineer starts a row, a few times a day), and printed every tick it was 124 lines in 3 h, which
 * the repeating-lines detector (#2848) rightly offered as a fault. So it is printed when its TEXT changes, and again after `SHARE_LINE_REMINDER_MS`:
 * the empty shelf is the chairman's unmet order and a standing state must not go quiet for good, and once a day is far under the detector's 30-tick threshold.
 */
export const SHARE_LINE_FILE = "product-share-line.json";

export const SHARE_LINE_REMINDER_MS = 24 * 60 * 60 * 1000;

/**
 * #4524: THE FLOOR BINDS PLAIN WORK ONLY. A `priority:chairman` row and a `priority` row are offered whatever the share is (the chairman's choice, of the three
 * options put to him, for `priority`), and the floor above is applied to the REST. With nothing else on offer the floor is not asked at all: its
 * `NO PRODUCT ROW OFFERABLE` line asks `product-manager` to stock a shelf that, with a priority row on it, is not empty.
 * @param offerable the rows on offer
 * @param read `offeredByFloor`'s options, and the verified chairman rows and emergency rows
 */
export function offeredByShare(offerable: any[], read: NonNullable<Parameters<typeof offeredByFloor>[1]> & { chairmanRows?: ReadonlySet<number>; emergencyRows?: ReadonlySet<number>; } = {}) {
  const exempt = offerable.filter((row) => exemptFromFloor(row, read.chairmanRows, read.emergencyRows));
  if (exempt.length === 0) return offeredByFloor(offerable, read);
  const rest = offerable.filter((row) => !exempt.includes(row));
  return [...exempt, ...(rest.length === 0 ? [] : offeredByFloor(rest, read))];
}

/**
 * THE ROWS THE ENGINEER POOL IS OFFERED. Below the floor, ONLY the product rows when any is offerable; when none is, every row as before and
 * ONE `NO PRODUCT ROW OFFERABLE` line, which `product-manager` reads as an order to stock the shelf. AN ENGINEER IS NEVER LEFT IDLE TO HOLD
 * A RATIO. Only the pool is restricted: a row a lane routes to its owner is not an engineer's start and passes through. ABSENT MEANS NOT
 * ASKED (`decide` sits on its complexity limit, so there is no default there): no starts or no declaration offers as the gate always did.
 *
 *        `shareMemory` (#3929) is where the line is remembered so it prints when it CHANGES; omitted, it prints every time it is reached.
 * The chairman's capacity order is that at least 60% of engineer starts go to product rows, and the gate enforces it.
 * @param offerable the rows on offer
 * @param options what the share is read from
 * @param options.starts the recorded engineer starts, absent when not asked
 * @param options.declaration the project declaration `dora` is read from, absent when not asked
 * @param options.shareLog writes the line, to stderr by default
 * @param options.shareMemory where the line is remembered, when given
 * @param options.shareMemory.stateDir the directory the line is remembered in
 * @param options.shareMemory.now the tick's time, when the line is remembered
 * @param options.paced true when pacing skipped the open rows this tick, so the line says the offer was not read rather than claiming no row is offerable
 */
function offeredByFloor(offerable: any[], { starts, declaration, shareLog = (line) => process.stderr.write(line), shareMemory, paced = false }: { starts?: { at: number; kind: string; }[]; declaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: (line: string) => void; shareMemory?: { stateDir: string; now?: number; }; paced?: boolean; } = {}) {
  if (starts === undefined || declaration === undefined) return offerable;
  const { product, of } = productShare(starts);
  if (product >= PRODUCT_SHARE_FLOOR) {
    forgetShareLine(shareMemory);
    return offerable;
  }
  return offerWithoutFloor({ offerable, declaration, share: { product, of }, paced, shareLog, shareMemory });
}

function offerWithoutFloor({ offerable, declaration, share, paced, shareLog, shareMemory }: { offerable: any[]; declaration: Parameters<typeof productRegionsOf>[0]; share: { product: number; of: number; }; paced: boolean; shareLog: (line: string) => void; shareMemory?: { stateDir: string; now?: number; }; }) {
  const pool = poolOf(offerable, declaration);
  const productRows = pool.filter((entry) => entry.kind === "product").map((entry) => entry.row);
  if (productRows.length > 0) {
    forgetShareLine(shareMemory);
    return [...offerable.filter((row) => laneOwnerOf(row) !== null), ...productRows];
  }
  const line = shareLineText({ paced, share, pool });
  if (shareLineDue(line, shareMemory)) shareLog(line);
  return offerable;
}

function poolOf(offerable: any[], declaration: Parameters<typeof productRegionsOf>[0]) {
  const regions = productRegionsOf(declaration);
  return offerable.filter((row) => laneOwnerOf(row) === null).map((row) => ({ row, ...rowKind(declaredRegionFiles(String(row.body ?? "")), regions) }));
}

function shareLineText({ paced, share, pool }: { paced: boolean; share: { product: number; of: number; }; pool: { row: any; unreadable: boolean; }[]; }): string {
  const unreadable = pool.filter((entry) => entry.unreadable).map((entry) => subjectRef(entry.row.repoKey, entry.row.number));
  if (paced) return `PRODUCT ROW OFFER NOT READ (share ${share.product}/${share.of}): the open rows were skipped by pacing this tick\n`;
  return `NO PRODUCT ROW OFFERABLE (share ${share.product}/${share.of})${unreadable.length > 0 ? `; counted org, Region unreadable or empty: ${unreadable.join(", ")}` : ""}\n`;
}

/**
 * The `{ key, paths }` a Region entry is judged against: each `dora` repository but the tool's and those declared `adopterFacing: false`, under the key `code` gives it.
 * The tool's is the one `code` declares under its key: releasable, and not product (atomaut is the org's, not the thing the org ships). Where `code` declares none, no repository is left out for it.
 * THE ONE PLACE `adopterFacing` IS READ FOR THE SHARE (#4399, `ceo` on #4378): a repository whose releasable change reaches no outside adopter contributes no product path, so a row whose every Region
 * entry sits under one reads `org`, while ONE entry under an adopter-facing repository keeps it `product` (`rowKind` reads `some`). An entry that omits the key is adopter-facing, as before.
 * A `dora` repository `code` does not declare has no key a Region entry could carry, so it is left out rather than guessed.
 */
export function productRegionsOf({ code, dora }: { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; }): { key: string; paths: string[]; }[] {
  const toolRepo = toolRepositoryIn(code);
  return dora.filter((entry) => entry.repo !== toolRepo && entry.adopterFacing !== false).flatMap((entry) => {
    const key = code.find((repository) => repository.repo === entry.repo)?.key;
    return key === undefined ? [] : [{ key, paths: entry.releasablePaths }];
  });
}

/**
 * `product` when ONE Region entry lies under a releasable path of the repository its key names, else `org`. `unreadable` is a Region the
 * parser found no entries in (`null`: no section; `[]`: a section naming no path), which counts as `org` and is SAID, never guessed.
 * A label cannot say what a product row is, so the row's own Region decides, and a row that names no files cannot claim to be product.
 * @param entries what `declaredRegionFiles` read
 * @param regions the releasable paths per repository key, from `productRegionsOf`
 */
export function rowKind(entries: string[] | null, regions: { key: string; paths: string[]; }[]): { kind: "product" | "org"; unreadable: boolean; } {
  if (entries === null || entries.length === 0) return { kind: "org", unreadable: true };
  const product = entries.some((entry) => {
    const { key, path } = splitRegionEntry(entry);
    return regions.some((region) => region.key === key && region.paths.some((releasable) => regionCovers(releasable, path)));
  });
  return { kind: product ? "product" : "org", unreadable: false };
}

/**
 * How many of the last `PRODUCT_SHARE_WINDOW` starts, newest by `at`, were product. `of` IS ALWAYS THE WINDOW: fewer recorded starts than ten
 * count as not product, so a gate with no history offers product rows first, which is the direction the order points.
 * @param starts the recorded starts, each with its time `at` and its `kind`
 */
export function productShare(starts: { at: number; kind: string; }[]): { product: number; of: number; } {
  const last = [...starts].sort((a, b) => a.at - b.at).slice(-PRODUCT_SHARE_WINDOW);
  return { product: last.filter((start) => start.kind === "product").length, of: PRODUCT_SHARE_WINDOW };
}

/**
 * Whether the line is to be printed now, remembering that it was. ABSENT MEMORY MEANS NOT ASKED: it prints every time, as it always did. A memory
 * that cannot be read (absent, empty, unparseable) or written prints, and never throws: a broken memory must not stop the orders behind it, and
 * must not silence the line either, for `recordEngineerStarts`'s reason.
 * @param line the text that would print
 * @param memory where the line is remembered, when given
 */
function shareLineDue(line: string, memory: { stateDir: string; now?: number; } | undefined) {
  if (memory === undefined) return true;
  const { stateDir, now = Date.now() } = memory;
  const path = `${stateDir}/${SHARE_LINE_FILE}`;
  const before = readJsonObject(path);
  if (before.line === line && Number.isFinite(before.at) && now - before.at < SHARE_LINE_REMINDER_MS) return false;
  rememberShareLine(path, { line, at: now });
  return true;
}

function rememberShareLine(path: string, value: Record<string, unknown>) {
  try {
    writeJsonObject(path, value);
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // The memory is unwritable, so it will not hold: print, which is the direction that cannot hide the empty shelf.
  }
}

/**
 * A tick that stocked the shelf (a product row on offer, or the share at the floor) ends the standing state, so a recurrence prints.
 * @param memory where the line is remembered, when given
 */
function forgetShareLine(memory: { stateDir: string; } | undefined) {
  if (memory === undefined) return;
  const path = `${memory.stateDir}/${SHARE_LINE_FILE}`;
  if (Object.keys(readJsonObject(path)).length === 0) return;
  clearShareLine(path);
}

function clearShareLine(path: string) {
  try {
    writeJsonObject(path, {});
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // Unwritable: the old line stays remembered, and a recurrence of the SAME text within a day stays quiet. The cost is one missed repeat, never a throw.
  }
}

/**
 * #3820: `decide`'s two arguments for the product share, read at the tick: the starts memory (local files, no `gh`) and the declaration `dora` is in.
 * @param openRows the open rows whose claims may be engineer starts
 */
export function engineerShareReads(openRows: any[]) {
  const declaration = homeProjectDeclaration();
  return { engineerStarts: recordEngineerStarts(openRows, { declaration }), projectDeclaration: declaration, shareMemory: { stateDir: REVIEWER_STATE_DIR } };
}

/**
 * THE LAST TEN ENGINEER STARTS, from the rows themselves and NO `gh` CALL: a start is a row the tick finds `in-progress` under a `session:worker-<n>`
 * label (a spawned engineer, which is the only kind that claims a new row today), recorded ONCE at the first tick that sees it, with its kind decided
 * THEN because the row's body is gone from the list once it closes. A seat's row (`session:ceo`) starts nothing. The time is the tick's, which is
 * up to one tick after the claim and orders starts exactly as the claims were ordered. NEVER THROWS, for `claimRefusalStreaksNow`'s reason: a
 * broken memory must not stop the orders behind it, and it reads as no history, which offers product first.
 * @param openRows the open rows whose claims are checked for new engineer starts
 * @param options what the starts memory is read from and written to
 * @param options.stateDir the directory the starts memory is in
 * @param options.declaration the project declaration `dora` is read from
 * @param options.now the tick's time
 * @param options.log where a failure is said
 */
export function recordEngineerStarts(openRows: any[], { stateDir = REVIEWER_STATE_DIR, declaration, now = Date.now(), log = (line) => process.stderr.write(line) }: { stateDir?: string; declaration: Parameters<typeof productRegionsOf>[0]; now?: number; log?: (line: string) => void; }): { row: string; at: number; kind: string; }[] {
  try {
    return keptStarts({ openRows, stateDir, declaration, now }).map(([row, start]) => ({ row, ...start }));
  } catch (err: any) {
    log(`engineer-starts: could not run (${String(err?.message ?? err).split("\n")[0]}) -- no history, so product rows are offered first this tick.\n`);
    return [];
  }
}

function keptStarts({ openRows, stateDir, declaration, now }: { openRows: any[]; stateDir: string; declaration: Parameters<typeof productRegionsOf>[0]; now: number; }) {
  const path = `${stateDir}/${ENGINEER_STARTS_FILE}`;
  const before = readJsonObject(path);
  const after = withNewStarts({ before, openRows, declaration, now });
  const kept = Object.entries(after).sort(([, a], [, b]) => a.at - b.at).slice(-PRODUCT_SHARE_WINDOW);
  if (JSON.stringify(Object.fromEntries(kept)) !== JSON.stringify(before)) writeJsonObject(path, Object.fromEntries(kept));
  return kept;
}

function withNewStarts({ before, openRows, declaration, now }: { before: Record<string, any>; openRows: any[]; declaration: Parameters<typeof productRegionsOf>[0]; now: number; }) {
  const regions = productRegionsOf(declaration);
  const after = { ...before };
  for (const row of openRows.filter(startedByAnEngineer)) {
    const ref = subjectRef(row.repoKey, row.number);
    after[ref] ??= { at: now, kind: rowKind(declaredRegionFiles(String(row.body ?? "")), regions).kind };
  }
  return after;
}

/**
 * A claimed row held by a `worker-<n>` session: the only claim that is an engineer START.
 * @param row the open row
 */
function startedByAnEngineer(row: any) {
  const labels = labelsOf(row);
  return labels.includes(CLAIM_LABEL) && labels.some((label) => label.startsWith(`${SESSION_PREFIX}worker-`));
}

