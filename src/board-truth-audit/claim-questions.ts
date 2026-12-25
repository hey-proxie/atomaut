/**
 * The claim questions of the board-truth audit: a claimed row whose holder is not live and whose claim record is stale, and an unclaimed row that carries claim leftovers.
 */

import { CLAIM_LABEL, CLAIM_RECORD_MARKER, STARTED_LABEL } from "../claims/claim-labels.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { CLAIM_FRESH_MS, NO_CODE_LEFT_LABEL, QUESTIONS } from "./board-truth-shapes.ts";
import type { BoardFacts, BoardRow, Finding } from "./board-truth-shapes.types.ts";
import { finding, labelsOf, ownerOf } from "./row-readings.ts";

/**
 * Labels only a claimed row has: `started`, `session:*` (the strip list of `claim-label-strip.ts`) and the holder's `no-code-left`.
 * @param label one label of the row
 */
const IS_CLAIM_ONLY = (label: string) => label === STARTED_LABEL || label === NO_CODE_LEFT_LABEL || label.startsWith(SESSION_PREFIX);

/**
 * @param facts the board's facts
 */
export function noClaimants(facts: BoardFacts): Finding[] {
  return facts.openRows.flatMap((row) => claimantOf(row, facts));
}

/**
 * @param row the open row
 * @param facts the board's facts
 * @param facts.now the clock, in epoch ms
 * @param facts.liveSessions the live sessions, or `null` when they were not read
 */
function claimantOf(row: BoardRow, { now, liveSessions }: BoardFacts): Finding[] {
  const labels = labelsOf(row);
  if (!labels.includes(CLAIM_LABEL)) return strayClaimFindings(row, labels);
  if (liveSessions === null) return [];
  const holders = labels.filter((label) => label.startsWith(SESSION_PREFIX)).map((label) => label.slice(SESSION_PREFIX.length));
  const recordAt = newestClaimRecord(row);
  const claimHeld = holders.some((h) => liveSessions.includes(h)) || (recordAt !== null && now - recordAt < CLAIM_FRESH_MS);
  if (claimHeld) return [];
  return [finding(row, { question: QUESTIONS.NO_CLAIMANT, field: `label \`${CLAIM_LABEL}\``,
    detail: `claimed by ${holders.length === 0 ? `no \`${SESSION_PREFIX}\` label` : holders.join(", ")}, not live, and no claim record inside ${CLAIM_FRESH_MS / 60000} min`, route: ownerOf(row) })];
}

function strayClaimFindings(row: BoardRow, labels: string[]): Finding[] {
  const stray = labels.filter(IS_CLAIM_ONLY);
  return stray.length === 0 ? [] : [finding(row, { question: QUESTIONS.NO_CLAIMANT, field: `label ${stray.map((label) => `\`${label}\``).join(", ")}`,
    detail: `${stray.join(", ")} on a row that is not \`${CLAIM_LABEL}\`: a claim's leftover`, route: ownerOf(row) })];
}

/**
 * @param row the row, with its comments
 * @returns the newest claim record's time, epoch ms
 */
function newestClaimRecord(row: BoardRow): number | null {
  const times = (row.comments ?? []).filter((c) => String(c.body ?? "").includes(CLAIM_RECORD_MARKER)).map((c) => Date.parse(c.createdAt ?? ""));
  const known = times.filter(Number.isFinite);
  return known.length === 0 ? null : Math.max(...known);
}
