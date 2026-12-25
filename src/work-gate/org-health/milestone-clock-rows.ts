/**
 * The primary milestone's rows as the clock counts them: an open row's state and whom it is owed to, and the adopter-facing rule that decides which rows count.
 */
import { labelsOf } from "../vocabulary.ts";
import { repoNow } from "../reads/read-memo-and-exit.ts";
import { rowKind, productRegionsOf } from "../causes/rows-offer.ts";
import { declaredRegionFiles, regionCovers, splitRegionEntry } from "../../specs/region-paths.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { idleWithOpenRowsReading, IDLE_REASONS } from "../../idle-with-open-rows.ts";
import { notBeforeDate } from "../../holds/waiting-condition.ts";
import { SESSION_PREFIX, LANE_PREFIX } from "../../project/project-vocabulary.ts";
import { PRIMARY_MILESTONE_LINE } from "../../org-health/thresholds.ts";
import { declaredClosedRows } from "../../row-claim/file-overlap-rule.ts";
import { toolRepositoryIn } from "../../project/project-config.ts";
import { epochOrNull } from "./tick-read-scope.ts";

/**
 * #4231: THE PRIMARY MILESTONE'S CLOCK FACT, from the open rows and pull requests the tick already read. THE MILESTONE IS DATA: the one whose description carries the `Primary: yes` line, found through
 * the `milestone` field of the open-row read, so a milestone with no open row is not seen here and reads as "no open row belongs to a primary milestone". A refused open-row read is `null` (unknown),
 * a refused pull-request list is `prsClose: null`. A pull request counts for the rows it DECLARES it closes (`Closes #n`, the merge-blocking field, read by the one reader the claim uses), in the
 * repository whose rows they are: the keyed code repositories' pull requests count too, since a row of this tracker is built in `agent-org`.
 * It carries no `endedAt`: `orgHealthReadings` fills it from the last merge the tick read (`lastMergedAt`), which is ONE PROXY FOR TWO EVENTS and not the milestone's own: it is later than the
 * milestone's last claim or pull request ending whenever anything else merged since, so it errs SILENT, never loud. It stays out of this call so the tick's merge read keeps ONE caller (#4047).
 * #4378: ONLY ADOPTER-FACING ROWS ARE COUNTED when `declaration` says which repositories are (`countedClockRows`); omitted, or declaring none, every open row of the milestone is counted as before.
 * @param input the open rows and pull requests the tick read, and the clock
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.keyedPrsRead the open pull requests of the other declared repositories
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.declaration the project's declaration, `undefined` when the clock does not ask
 */
export function milestoneClockFact({ openRowsRead, prsRead, keyedPrsRead = [], now, declaration }: { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead?: any[]; now: number; declaration?: Parameters<typeof adopterRowKind>[1]; }): Omit<import("../../org-health/fleet-build-readings.types.ts").MilestoneClockFact, "endedAt"> | null {
  if (openRowsRead === null) return null;
  const marked = new Map(openRowsRead.map((row) => row.milestone).filter((m) => m && PRIMARY_MILESTONE_LINE.test(String(m.description ?? ""))).map((m) => [Number(m.number), String(m.title ?? "")]));
  const primaries = [...marked].map(([number, title]) => ({ number, title }));
  const rows = primaries.length === 1 ? openRowsRead.filter((row) => Number(row.milestone?.number) === primaries[0].number).flatMap((row) => countedClockRows(row, now, declaration)) : [];
  const closing = (pr: any) => declaredClosedRows(pr.body, { prRepo: pr.repo ?? repoNow() });
  return { primaries, rows, prsClose: prsRead === null ? null : [...prsRead, ...keyedPrsRead].flatMap(closing) };
}

/**
 * #4378: ONE OPEN ROW OF THE PRIMARY MILESTONE AS THE CLOCK COUNTS IT -- `[]` for a row that reads as org (it neither holds the alarm quiet nor makes it fire), the row for an adopter-facing one, and for a row
 * whose Region cannot be read a row with NO creation time, which is how `milestoneClockReading` already says unknown: it is never counted as product. An `epic` is the milestone's own container and carries no Region, so
 * it is not classified. Dormant (`declaration` omitted, or no `adopterFacing` declared) it is the row as before.
 * @param row the open row
 * @param now the tick's clock, in epoch milliseconds
 * @param declaration the project's declaration, `undefined` when the clock does not ask
 */
function countedClockRows(row: any, now: number, declaration: Parameters<typeof adopterRowKind>[1] | undefined): import("../../org-health/fleet-build-readings.types.ts").ClockRow[] {
  const counted = clockRowOf(row, now);
  if (declaration === undefined || !adopterFacingDeclared(declaration) || counted.epic) return [counted];
  const { kind, unreadable } = adopterRowKind(declaredRegionFiles(String(row.body ?? "")), declaration);
  if (kind === "adopter") return [counted];
  return unreadable ? [{ ...counted, createdAt: null, state: "Region unreadable, so not known to be adopter-facing" }] : [];
}

/**
 * #4378: WHETHER THE PROJECT HAS SAID WHICH OF ITS REPOSITORIES REACH AN ADOPTER. The primary-milestone rule below is dormant until a `dora` entry names `adopterFacing` (either value): a project that has
 * declared nothing is read exactly as before, because without the key #3820's `rowKind` is the only fact and it calls a docs-only Region org, which would take a real row out of the count.
 * @param declaration the project's declaration, with its `dora` entries
 * @param declaration.dora the repositories the project releases, with their paths
 */
export const adopterFacingDeclared = (declaration: { dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; }): boolean => declaration.dora.some((entry) => entry.adopterFacing !== undefined);

/**
 * #4378: IS THIS ROW ADOPTER-FACING -- #3820's `rowKind`, said back as `adopter` or `org` with the entry that made it org. `unreadable` is
 * `rowKind`'s own word for a Region it found no entries in: such a row is `org` here and the CALLER decides what that means (`row-file` refuses it, the clock counts it unknown). WHICH repositories are
 * adopter-facing is decided in ONE place, `productRegionsOf`, which the #3820 product share reads too (#4399), so the two cannot disagree.
 * a11ign/a11ign#4084: ONE entry under an `adopterDocs` prefix of an adopter-facing repository makes the row `adopter` as well. The prefixes go through the SAME `productRegionsOf` (as that repository's
 * paths), so a repository the share leaves out (the tool's, one declared `adopterFacing: false`) contributes none here either. THIS IS THE ONLY READER OF `adopterDocs`: the releasable-change
 * decision and the share (`productRegionsOf` over `releasablePaths`) never see it, by `ceo`'s ruling.
 * @param entries what `declaredRegionFiles` read
 * @param declaration the project's declaration: its code and `dora` entries
 * @param declaration.code the code repositories the project declares, each with its key
 * @param declaration.dora the repositories the project releases, with their paths
 */
export function adopterRowKind(entries: string[] | null, declaration: { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; adopterDocs?: string[]; }[]; }): { kind: "adopter" | "org"; unreadable: boolean; because: string | null; } {
  const { kind, unreadable } = rowKind(entries, productRegionsOf(declaration));
  if (kind === "product") return { kind: "adopter", unreadable, because: null };
  if (unreadable) return { kind: "org", unreadable, because: "its Region names no path, so it cannot be read as adopter-facing" };
  const docs = productRegionsOf({ code: declaration.code, dora: declaration.dora.map((entry) => ({ ...entry, releasablePaths: entry.adopterDocs ?? [] })) });
  if (rowKind(entries, docs).kind === "product") return { kind: "adopter", unreadable, because: null };
  const reasons = (entries ?? []).map((entry) => orgEntryReason(entry, declaration));
  return { kind: "org", unreadable, because: reasons.find((reason) => reason.includes("adopterFacing: false")) ?? reasons[0] };
}

/**
 * #4378: WHY A REGION ENTRY IS NOT ADOPTER-FACING, in the words a filer can act on: the entry, and either the `adopterFacing: false` repository it lies under, the tool itself, or the plain absence of
 * a releasable path. The `adopterFacing: false` reading wins over the others because it is the one #3820's `rowKind` alone would have called product.
 * @param entry the Region entry
 * @param declaration the project's declaration: its code and `dora` entries
 * @param declaration.code the code repositories the project declares, each with its key
 * @param declaration.dora the repositories the project releases, with their paths
 */
function orgEntryReason(entry: string, declaration: { code: { key: string; repo: string; }[]; dora: { repo: string; releasablePaths: string[]; adopterFacing?: boolean; }[]; }): string {
  const { key, path } = splitRegionEntry(entry);
  const repo = declaration.code.find((code) => code.key === key)?.repo;
  const dora = declaration.dora.find((candidate) => candidate.repo === repo);
  if (dora?.adopterFacing === false && dora.releasablePaths.some((releasable) => regionCovers(releasable, path))) {
    return `\`${entry}\` lies under a releasable path of ${repo}, which is declared \`adopterFacing: false\` in the project declaration`;
  }
  if (repo === toolRepositoryIn(declaration.code)) return `\`${entry}\` is in ${repo}, the tool itself, which is released but is not what the project ships`;
  return `\`${entry}\` lies under no releasable path of an adopter-facing repository`;
}

/**
 * #4231: ONE OPEN ROW OF THE PRIMARY MILESTONE AS THE CLOCK READS IT. Claimed is `session:*` OR a bare `in-progress`: an unnamed holder is not proof of an idle milestone (`idle-with-open-rows` reads
 * it the same way). The state is `idleWithOpenRowsReading`'s own, asked of this one row with no engineer roster: a row's reason for not being built is decided once, there.
 * The epic flag is for the naming (`milestoneClockReading` skips epics), not for the state.
 * @param row the open row
 * @param now the tick's clock, in epoch milliseconds
 */
function clockRowOf(row: any, now: number): import("../../org-health/fleet-build-readings.types.ts").ClockRow {
  return { ...clockRowState(row, now), epic: labelsOf(row).includes("epic") };
}

function clockRowState(row: any, now: number): Omit<import("../../org-health/fleet-build-readings.types.ts").ClockRow, "epic"> {
  const labels = labelsOf(row);
  const createdAt = epochOrNull(row.createdAt);
  const claimed = labels.some((label) => label.startsWith(SESSION_PREFIX)) || labels.includes(CLAIM_LABEL);
  if (claimed) return { number: row.number, createdAt, claimed, state: "claimed", owes: "its claimant" };
  const idle = idleWithOpenRowsReading({ now, engineers: [], openRows: [row] });
  const lane = labels.filter((label) => label.startsWith(LANE_PREFIX)).map((label) => label.slice(LANE_PREFIX.length)).find((owner) => owner !== "any");
  const finding = idle?.kind === "idle" ? idle.findings[0] : undefined;
  return finding === undefined ? dateHeldState({ number: row.number, createdAt, body: row.body, lane }) : findingState({ number: row.number, createdAt, finding, lane });
}

function dateHeldState({ number, createdAt, body, lane }: { number: number; createdAt: number | null; body: Parameters<typeof notBeforeDate>[0]; lane: string | undefined; }): Omit<import("../../org-health/fleet-build-readings.types.ts").ClockRow, "epic"> {
  const date = notBeforeDate(body);
  return { number, createdAt, claimed: false, state: date === null ? "date-held" : `date-held until ${date}`, owes: lane ?? "product-manager, who decides whether another row can start meanwhile" };
}

function findingState({ number, createdAt, finding, lane }: { number: number; createdAt: number | null; finding: { kind: string; reason: string; }; lane: string | undefined; }): Omit<import("../../org-health/fleet-build-readings.types.ts").ClockRow, "epic"> {
  const suffix = finding.reason.slice(finding.kind.length);
  const state = `${CLOCK_STATE[finding.kind] ?? finding.kind.toLowerCase().replace(/_/g, " ")}${CLOCK_STATE[finding.kind] === undefined ? suffix : ""}`;
  return { number, createdAt, claimed: false, state, owes: lane ?? CLOCK_OWES[finding.kind]?.(suffix.trim()) ?? "product-manager" };
}

/**
 * #4231: WHAT AN IDLE REASON IS CALLED IN THE MILESTONE ALARM, and who owes the row's next move when the reason alone says. A `lane:<owner>` label outranks both (`ceo`'s epic is `ceo`'s),
 * and an answer owed names its session. Every reason this table lacks is printed as `IDLE_REASONS` spells it, and owed by `product-manager`, the first reader for rows.
 */
const CLOCK_STATE: Readonly<Record<string, string>> = Object.freeze({ [IDLE_REASONS.READY_UNOFFERED]: "ready, unclaimed", [IDLE_REASONS.SHELVED]: "ready, shelved by the gate" });

const CLOCK_OWES: Readonly<Record<string, (suffix: string) => string>> = Object.freeze({
  [IDLE_REASONS.BLOCKED_BY]: (suffix) => `the owner of ${suffix}, the blocking row`,
  [IDLE_REASONS.ANSWER_OWED]: (suffix) => suffix,
  [IDLE_REASONS.WAITING_FOR]: () => "the session that set the wait",
});
