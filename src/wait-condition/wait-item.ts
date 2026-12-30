// @ts-check
/** A raw `gh` row or pull request as the wait readers see it. Relative imports only: `work-gate.ts` imports this file before any build. */
import type { CommentFact, RawWaitRow, WaitItem } from "../holds/wait-condition.types.ts";
import type { PrLabel } from "../pulls/pr-state/red-pr.types.ts";

/**
 * @param label a label: a `{ name }` object from `gh --json labels`, or a plain string in a fixture
 * @returns the label's name
 */
const labelName = (label: PrLabel): string => String((typeof label === "string" ? undefined : label?.name) ?? label);

/**
 * @param raw the raw gh row, with its `comments`
 * @returns the comments, each with its body and creation time in epoch ms
 */
const commentsOf = (raw: RawWaitRow): CommentFact[] => (raw?.comments ?? []).map((c) => ({ body: String(c?.body ?? ""), createdAt: Date.parse(c?.createdAt ?? "") }));

/**
 * @param raw the raw gh row, with its `blockedBy` edges
 * @returns the blockers GitHub still lists as open: a closed one is a condition that has cleared
 */
const openBlockersOf = (raw: RawWaitRow): number => (raw?.blockedBy?.nodes ?? []).filter((n) => String(n?.state ?? "OPEN").toUpperCase() === "OPEN").length;

/**
 * @param raw the raw gh row, with its `blockedBy` edges
 * @returns the numbers of the open blockers, for a reader that must know WHICH row an edge names
 */
const openBlockerNumbersOf = (raw: RawWaitRow): number[] => (raw?.blockedBy?.nodes ?? [])
  .filter((n) => String(n?.state ?? "OPEN").toUpperCase() === "OPEN" && Number.isSafeInteger(Number(n?.number))).map((n) => Number(n.number));

/**
 * A raw `gh` row or pull request, as a `WaitItem`.
 * @param raw the raw `gh` row or pull request
 * @param kind whether it is a pull request or a row
 * @returns the item as the wait readers see it
 */
export function waitItemOf(raw: RawWaitRow, kind: "pr" | "row"): WaitItem {
  const updated = Date.parse(raw?.updatedAt ?? "");
  return {
    kind, number: Number(raw?.number), ...(raw?.repoKey && { repoKey: String(raw.repoKey) }), ...(raw?.repoKey && raw.repo && { repo: String(raw.repo) }),
    labels: (raw?.labels ?? []).map(labelName), body: String(raw?.body ?? ""), comments: commentsOf(raw), openBlockers: openBlockersOf(raw),
    blockers: openBlockerNumbersOf(raw),
    updatedAt: Number.isFinite(updated) ? updated : null,
  };
}
