/**
 * The checks for waits stated in prose, and for edges onto multi-done-when rows that were added after the filing tool began to refuse them.
 */
import { READY_LABEL } from "../claims/claim-labels.ts";
import { proseBlockers } from "../holds/waiting-condition.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import { rowName, trackerRepository } from "./tracker-walk/audit-scope.ts";
import { ghRun, issuePages, listUntilShort } from "./tracker-walk/page-walk.ts";
import { umbrellaEdge } from "../wait-condition/umbrella-edge.ts";
import type { IssueWithWaits, RowWithEdges, UmbrellaEdge, UmbrellaEdgeInput } from "./waits-and-umbrella-edges.types.ts";

/**
 * Names the rows that state a wait in prose and nowhere a machine can read it, so the gate can see it.
 * It names and never refuses, since a row may legitimately discuss blocking. The remedy is one `gh issue edit --add-blocked-by <n>` or one `Not-before: YYYY-MM-DD` line.
 */
export function reportProseBlockers() {
  const issues = fetchIssuesWithWaits();
  const found = proseBlockers(issues);
  for (const { number, quote } of found) {
    process.stdout.write(`  ${rowName(number)}: "${quote}" -- stated in prose, invisible to the gate\n`);
  }
  process.stdout.write(`waits stated in prose: ${found.length} of ${issues.length} open row(s)`
    + `${found.length > 0 ? " -- record each as `--add-blocked-by` or `Not-before:`, or say it is only discussion" : ""}\n`);
  return found.length;
}

/**
 * Reads the open rows with the two fields a wait can live in, which `fetchIssues` does not carry.
 * It is read through `listUntilShort`, not a hand-set limit, because a hand-set cap goes dark silently once the population passes it. Each row carries only the fields this read asks for.
 */
function fetchIssuesWithWaits(): IssueWithWaits[] {
  return listUntilShort({ what: "open issues with waits", list: issuePages({ state: "open", fields: ["number", "body", "blockedBy"] }) }) as IssueWithWaits[];
}

export const UMBRELLA_EDGE_REFUSED_FROM = "2026-10-08T00:00:00Z";

/**
 * Names the edges onto a multi-done-when row that were added after the filing tool began to refuse them. The remedy is a `Waiting-for:` line or `Waits-on-done-when:`.
 */
export function reportNewUmbrellaEdges() {
  const rows = listUntilShort({ what: "open rows with edges", list: issuePages({ state: "open", fields: ["number", "body", "labels", "blockedBy"] }) }) as RowWithEdges[];
  const found = newUmbrellaEdges({ rows, addedAt: edgeAddedAt });
  for (const { holder, blocker, doneWhens, addedAt } of found) {
    process.stdout.write(`  ${rowName(holder)}: blocked-by ${rowName(blocker)} (${doneWhens} done-whens) added ${addedAt} names no done-when and no Waiting-for condition\n`);
  }
  return found.length;
}

/**
 * The newest `blocked_by_added` event of this edge in the holder's timeline.
 * @param holder the row that is blocked
 * @param blocker the row that blocks it
 * @returns when the edge was added
 */
function edgeAddedAt(holder: number, blocker: number): string {
  const added = hostRows().blockedByAddedAtOf({ repo: trackerRepository(), holder, blocker, run: ghRun() });
  if (added === null) throw new Error(`#${holder}'s timeline has no blocked_by_added event for #${blocker}, so when the edge was added is not known`);
  return added;
}

/**
 * Whether a row carries the `ready` label, as a string or as a GitHub label object.
 * @param row the row, with its labels
 */
const isReady = (row: RowWithEdges): boolean => (row.labels ?? []).some((label) => (typeof label === "string" ? label : label.name) === READY_LABEL);

/**
 * The edges onto a multi-done-when row that were added on or after `UMBRELLA_EDGE_REFUSED_FROM`, the instant the filing tool began to refuse them. Earlier edges are the gate's to report, not refused retroactively.
 * An edge whose date cannot be read throws, since an unknown date is a check that did not answer, never a pass.
 * @param given the rows and the date reader
 * @param given.rows the open rows, each with its body, labels and blockers
 * @param given.addedAt when the edge from the holder to the blocker was added
 */
export function newUmbrellaEdges({ rows, addedAt }: UmbrellaEdgeInput): UmbrellaEdge[] {
  const bodyOf = new Map(rows.map((row) => [row.number, row.body ?? ""]));
  return rows.filter(isReady).flatMap((row) => (row.blockedBy?.nodes ?? []).flatMap((node) => {
    const blocker = Number(node.number);
    const isOpen = String(node.state ?? "OPEN").toUpperCase() === "OPEN" && bodyOf.has(blocker);
    const edge = isOpen ? umbrellaEdge({ holderBody: row.body ?? "", blocker: { number: blocker, body: (bodyOf.get(blocker) as string) } }) : null;
    const when = edge ? addedAt(row.number, blocker) : "";
    return edge && when >= UMBRELLA_EDGE_REFUSED_FROM ? { holder: row.number, blocker, doneWhens: edge.doneWhens, addedAt: when } : [];
  }));
}
