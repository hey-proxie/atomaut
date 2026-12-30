/**
 * The reads of the Regions B4 compares: the asking row's own, and those of the rows that are claimed.
 */

import { CLAIM_LABEL } from "../../../claims/claim-labels.ts";
import { gh, lookup } from "../../../merge-guard/lookups.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import { extractRegionSection } from "../../../region-paths/region-section.ts";
import { declaredRegionFiles } from "../../../specs/region-paths.ts";
import { readClaimedRows } from "../../../ticket-port/rows-by-label.ts";
import type { RowsLookupSeams } from "../../held-row/own-pr-health-rule/row-pulls.types.ts";
import type { ClaimedRegion, ClaimedRegionsLookupOptions, LooselyLabelled, NamedLabel, RegionRow, RootFilesOption } from "./region-reads.types.ts";

/**
 * THE LABEL THAT SAYS "I HOLD NO FILES". A holder sets it on its claimed row when no code is left to write (or `ceo` / `product-manager` set it on the holder's word), and removes it if code turns out to remain. {@link claimedRegionsOf} drops a row carrying it, and the shelving reason names it, from this one constant.
 *
 * It is the holder's own word and nothing checks it, so a holder that labels a row and then edits the file reproduces, for that window, the state before the claimed-row reservation; the pull-request half of B4 catches it at the first push. It drops only the claimed-row reservation: an open pull request declaring `Closes #<row>` is compared by its files as ever, labelled or not.
 */
export const NO_CODE_LEFT_LABEL = "no-code-left";

const isNamed = (label: unknown): label is NamedLabel => typeof label === "object" && label !== null && "name" in label;

const hasLabel = (row: LooselyLabelled, name: string) => (row?.labels ?? []).some((label) => String((isNamed(label) ? label.name : undefined) ?? label) === name);

const FENCE_LINE = /^\s*(?:```|~~~)/;

/**
 * THE CLAIM'S READ OF WHO HOLDS WHAT -- the tracker's open `in-progress` rows, bodies and `blockedBy` edges included. `null` on a
 * failed read, which is INCONCLUSIVE and NEVER "nobody holds a file": the caller refuses on it, because a comparison that cannot be made
 * must not pass as a comparison that found nothing.
 *
 * It reads the connection through {@link readClaimedRows} rather than `gh issue list --label in-progress`, which `gh` sends as a GraphQL search whose allowance can run out.
 *
 * @param given the read's seams: the runner, the tracker and the root files
 * @param given.run the `gh` runner the rows are read through
 * @param given.repo the tracker whose rows are listed
 * @param given.rootFiles the tree's root files root-level Region entries are anchored to, defaulting to `origin/main`'s
 */
export function lookupClaimedRegions({ run = gh, repo: repository = REPO, rootFiles }: ClaimedRegionsLookupOptions = {}): ClaimedRegion[] | null {
  return lookup(() => claimedRegionsOf(readClaimedRows({ run, repo: repository }), rootFiles === undefined ? undefined : { rootFiles }));
}

/**
 * THE OTHER ROWS THAT ARE CLAIMED, in the shape {@link claimedRegionOverlapReason} reads, from open rows that carry `in-progress`
 * and a body -- the gate's `openRows` (which already carry `labels`, `body` and `blockedBy`), so the gate makes no call of its own for
 * this. A row whose body has no Region section declares no file and is dropped: it can collide with nothing.
 *
 * A row labelled {@link NO_CODE_LEFT_LABEL} holds no file and is dropped too, and a row's Region is read by its fence
 * ({@link claimedRegionFiles}). The label is read from the same list, so it costs no call.
 *
 * @param rows `null` is "not read", and yields `null` -- NEVER `[]`, which would say nobody holds a file
 * @param options passed to `declaredRegionFiles`, so a test can name its own tree
 * @param options.rootFiles the tree's root files root-level Region entries are anchored to
 */
export function claimedRegionsOf(rows: RegionRow[] | null, options?: RootFilesOption): ClaimedRegion[] | null {
  if (!Array.isArray(rows)) return null;
  return rows
    .filter((row) => hasLabel(row, CLAIM_LABEL) && !hasLabel(row, NO_CODE_LEFT_LABEL))
    .flatMap((row) => {
      const files = claimedRegionFiles(String(row?.body ?? ""), options) ?? [];
      const blockedBy = (row?.blockedBy?.nodes ?? []).map((n) => Number(n.number));
      return files.length === 0 ? [] : { number: Number(row.number), files, blockedBy };
    });
}

/**
 * A CLAIMED ROW'S REGION, WHERE THE FENCE IS THE DECLARATION. A Region section that holds a fenced block declares what is
 * inside the fence and nothing around it: the prose beside a fence is where a row says what it does NOT edit, and the Region reader
 * declares a root-level file named anywhere in the section, so prose naming a file reserved it. A section
 * with no fence is read as `declaredRegionFiles` reads it, prose included. Only the claimed-row reservation reads this way: a row's
 * OWN Region (the asking side) is read as today, so a row that names a path in prose still asks for it.
 *
 * Reads the fence out of `extractRegionSection`'s text and hands the fenced lines back to `declaredRegionFiles` under a heading, so
 * the path grammar is the one grammar and the two cannot disagree about what a fenced line declares.
 *
 * @param body the claimed row's issue body
 * @param options passed to `declaredRegionFiles`
 * @param options.rootFiles the tree's root files root-level Region entries are anchored to
 * @returns `null` for a body with no Region section, as `declaredRegionFiles`
 */
function claimedRegionFiles(body: string, options?: RootFilesOption): string[] | null {
  const fenced = fencedLinesOf(extractRegionSection(body) ?? "");
  return declaredRegionFiles(fenced === null ? body : `## Region\n${fenced.join("\n")}`, options);
}

/**
 * The lines of every fenced block in `section`, fences included, or `null` when it holds none.
 *
 * @param section the Region section's text
 */
function fencedLinesOf(section: string): string[] | null {
  let isInFence = false;
  const kept = section.split(/\r\n|\r|\n/).filter((line) => {
    const isFence = FENCE_LINE.test(line);
    if (isFence) isInFence = !isInFence;
    return isFence || isInFence;
  });
  return kept.length === 0 ? null : kept;
}

/**
 * This row's own declared files, read from its issue body's `## Region` section: what this row
 * DECLARES it will change, never every path its prose merely mentions (a worked example, a fixture, a
 * quote of someone else's file). `null` on a failed lookup OR a body with no Region section at all -- the
 * caller (`sessionEligibilityReason`) already treats a `null` result as "cannot ask" and skips the
 * overlap check rather than refusing, so a genuinely Region-less row is never blocked over a comparison
 * it cannot make. `[]` for a Region section that names no source path (prose only) -- a real, comparable
 * answer, distinct from having nothing to read at all. A standalone directory line is a prefix.
 *
 * The row is read from `repo`, the TRACKER it lives in (default the first), and its entries may carry a repository prefix
 * (`nvda-worker:src/x.ts`) -- returned as written, for `fileOverlapReason` to place. One `gh` call, whatever the repositories.
 *
 * A ROW LABELLED {@link NO_CODE_LEFT_LABEL} ASKS FOR NO FILE, whatever its Region still names, because the asking side read the body alone and refused a reopened verify-only row against files its finished build had edited. The labels ride the same `gh issue view` as the body (`bodyAndLabelsOf`), so the claim still makes one call, and `[]` is a real "no files", never `null`, which would say the question could not be asked.
 *
 * @param issueNumber the claimed row's issue number
 * @param given the read's runner and tracker
 * @param given.run the `gh` runner
 * @param given.repo the tracker whose row is read
 */
export function lookupMyRegionFiles(issueNumber: number, { run = gh, repo: repository = REPO }: RowsLookupSeams = {}): string[] | null {
  return lookup(() => {
    const parsed = rows().bodyAndLabelsOf({ repo: repository, number: issueNumber, run });
    if (hasLabel(parsed, NO_CODE_LEFT_LABEL)) return [];
    return declaredRegionFiles(parsed.body ?? "");
  });
}
