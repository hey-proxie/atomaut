/**
 * What one row says, read from its title, labels and body: the session a row is handed to, the rows a pull request body closes, and the chairman's ruling URLs a body carries.
 */

import { LANE_ANY_LABEL, LANE_PREFIX, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { declaredRegionFiles } from "../specs/region-paths.ts";
import type { BoardRow, Finding } from "./board-truth-shapes.types.ts";
import type { ClosedRef, FindingDetails } from "./row-readings.types.ts";

const PRODUCT_MANAGER = "product-manager";

/**
 * @param row the row whose labels are read
 * @returns the label names
 */
export const labelsOf = (row: BoardRow): string[] => (row.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name)));

/**
 * @param row the row the finding is about
 * @param given what the finding says
 * @param given.question the question it answers
 * @param given.field the field the row disagrees in
 * @param given.detail what disagrees, in words
 * @param given.route the session that must act, `product-manager` when none is given
 */
export const finding = (row: BoardRow, { question, field, detail, route = PRODUCT_MANAGER }: FindingDetails): Finding => ({ question, number: row.number, field, detail, route });

/**
 * An `epic` with children, every one of them closed.
 * @param row the open row
 */
export const isEpicAllClosed = (row: BoardRow): boolean => labelsOf(row).includes("epic") && (row.subIssuesSummary?.total ?? 0) > 0
  && row.subIssuesSummary?.completed === row.subIssuesSummary?.total;

/** A title that makes a child a non-build row: the spike, decision and measurement kinds. */
const NON_BUILD_TITLE = /^(SPIKE|Decision|Measure)\b/;

/**
 * Why a closed child is not a build row, or `null` when it is one: its title says spike, decision or measure, or its Region is declared and every path in it is under `docs/`.
 * The Region is read by the gate's own grammar (`declaredRegionFiles`), whose `<repo>:` prefix is removed first. Its root-level files are not declared here (`rootFiles` is empty,
 * so the read needs no git), which reads a Region of docs and a root file as docs-only: the error is toward a finding the chairman can close with one ruling, never away from one.
 * @param child the closed child row
 * @returns the kind, for the brief
 */
export function nonBuildKindOf(child: BoardRow): string | null {
  const title = NON_BUILD_TITLE.exec(child.title ?? "");
  if (title) return title[1].toLowerCase() === "measure" ? "a measure" : `a ${title[1].toLowerCase()}`;
  const paths = (declaredRegionFiles(child.body ?? "", { rootFiles: new Set() }) ?? []).map((path) => path.replace(/^[A-Za-z0-9._-]+:/, ""));
  return paths.length > 0 && paths.every((path) => path.startsWith("docs/")) ? "a docs row" : null;
}

const CHAIRMAN_RULING_LINE = /^[ \t]*Chairman-ruling:[ \t]*(\S+)/gim;

/**
 * The URLs on a row's `Chairman-ruling:` lines.
 * @param body the row's body, or `undefined`
 */
export function rulingUrlsOf(body: string | undefined = ""): string[] {
  return String(body).matchAll(CHAIRMAN_RULING_LINE).map((m) => m[1]).toArray();
}

/**
 * THE ROWS A PULL REQUEST BODY CLOSES: `close-rows-for-merged-pr.ts`'s `declaredRowsFromBody`, COPIED because that module's graph reaches `wake.ts`, which imports
 * `org-health.ts`, which imports this: a cycle that left test files unable to load (`Cannot access 'ORDER_STALL_MINUTES' before initialization`). The test pins the
 * two equal on the same fixtures. It stays unqualified-only for that reason: `closedRefsOf` reads the qualified form too.
 * @param body the pull request's body
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a pull request's body is null when it has none, and a default parameter takes only undefined
export function closesOf(body: string | null | undefined): number[] {
  const numbers = (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*(#\d+(?:\s*(?:,|and)\s*#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return match[1].matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray();
  });
  return [...new Set(numbers)];
}

/**
 * THE ROWS A PULL REQUEST BODY CLOSES, each with the repository it names: `Closes #n` names `repo` null (the tracker the pull request is read for), and
 * `Closes owner/name#n` names that repository. A line may mix the two in one list, as `closesOf`'s grammar does for the unqualified form. The name is lower-cased, since GitHub reads it so.
 * @param body the pull request's body
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a pull request's body is null when it has none, and a default parameter takes only undefined
export function closedRefsOf(body: string | null | undefined): ClosedRef[] {
  return (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*((?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*(?:,|and)\s*(?:[\w.-]+\/[\w.-]+)?#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return match[1].matchAll(/([\w.-]+\/[\w.-]+)?#(\d+)/g).map((m) => ({ repo: m[1]?.toLowerCase() ?? null, number: Number(m[2]) })).toArray();
  });
}

/**
 * The session that must act on a row the gate cannot fix with a field: its holder, else its lane owner, else `product-manager`.
 * @param row the row that needs an owner
 */
export function ownerOf(row: BoardRow) {
  const labels = labelsOf(row);
  const holder = labels.find((label) => label.startsWith(SESSION_PREFIX));
  if (holder) return holder.slice(SESSION_PREFIX.length);
  const lane = labels.find((label) => label.startsWith(LANE_PREFIX) && label !== LANE_ANY_LABEL);
  return lane ? lane.slice(LANE_PREFIX.length) : PRODUCT_MANAGER;
}
