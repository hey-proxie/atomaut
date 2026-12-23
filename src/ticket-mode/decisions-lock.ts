// @ts-check

const held = new Set<string>();

/**
 * The refusal of a Decisions write while another holds the ticket.
 * @param key the ticket's key
 */
export const DECISIONS_BUSY = (key: string): string => `a decision or an answer for ${key} is being written: send yours when it has been`;

/**
 * Hold `key` for a Decisions write: true when it was free and is now held, false when another write holds it. Release it with {@link releaseDecisions}.
 * Two writes at once would each start from the same description and drop one entry, so each holds the ticket; the key is upper-cased because the tracker matches keys without regard to case.
 * @param key the ticket's key
 */
export function holdDecisions(key: string): boolean {
  const ticket = key.toUpperCase();
  if (held.has(ticket)) return false;
  held.add(ticket);
  return true;
}

/**
 * Release `key`, held by {@link holdDecisions}.
 * @param key the ticket's key
 */
export const releaseDecisions = (key: string): void => {
  held.delete(key.toUpperCase());
};
