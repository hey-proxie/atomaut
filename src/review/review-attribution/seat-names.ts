/** How a pull request or row of any declared repository is named: as a seat, as a ledger key and in words. */
import type { RepositoryKey, RepositorySubject } from "./seat-names.types.ts";

/** @param key @returns {boolean} */
const isPrimary = (key: RepositoryKey | undefined): boolean => key === undefined || key === "";

/**
 * How a session or a person is TOLD about the subject: `#7`, or `agent-org#7`.
 * @param subject @returns {string}
 * @param subject.repoKey the RepositoryKey
 * @param subject.number the number or string
 */
export function subjectMention(subject: RepositorySubject): string {
  return isPrimary(subject.repoKey) ? `#${Number(subject.number)}` : subjectRef(subject.repoKey, subject.number);
}

/**
 * The token a ledger, marker or queue key carries for subject `number` of repository `key`: `7`, or `agent-org#7`.
 * @param key @param {number | string} number @returns {string}
 */
export function subjectRef(key: RepositoryKey | undefined, number: number | string): string {
  return isPrimary(key) ? String(Number(number)) : `${key}#${Number(number)}`;
}

/**
 * The reviewing session of pull request `pr.number` in repository `pr.repoKey`: `reviewer-<n>` for the primary project
 * and `reviewer-<key>-<n>` for any other, so PR 7 in two repositories is two seats.
 * @param pr @returns {string}
 * @param pr.repoKey the RepositoryKey
 * @param pr.number the number or string
 */
export function reviewerSeat(pr: RepositorySubject): string {
  return seatName("reviewer", pr.repoKey, pr.number);
}

/**
 * A session name: `<role>-<n>` for the empty key, `<role>-<key>-<n>` otherwise.
 * @param role The role the session plays, such as `reviewer`.
 * @param key The repository's key, empty for the primary project.
 * @param number The pull request number.
 * @returns
 */
export function seatName(role: string, key: RepositoryKey | undefined, number: number | string): string {
  return isPrimary(key) ? `${role}-${Number(number)}` : `${role}-${key}-${Number(number)}`;
}
