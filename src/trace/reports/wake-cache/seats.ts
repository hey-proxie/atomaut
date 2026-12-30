/**
 * The seats the wake-cache report covers, and which one a session is read as.
 */

/** The seats whose window outlives a wake (or is cleared between wakes, #3440). Each is its own population, because each has its own CLAUDE.md and its own cadence. */
export const STANDING_SEATS = ["ceo", "product-manager", "orchestrator", "liaison"];

/** Reviewers are one instance per pull request, so they are read as one class: a sample of what a per-row instance pays, not a seat. */
export const REVIEWERS = "reviewer-*";

const REVIEWER_SESSION = /^reviewer-\d+$/;

/**
 * Returns the seat a session is read as, or null for one this report does not cover
 * @param session the session's name as the store records it
 */
export function seatOf(session: string): string | null {
  if (STANDING_SEATS.includes(session)) return session;
  return REVIEWER_SESSION.test(session) ? REVIEWERS : null;
}
