/**
 * What a worker's `partial` declaration says remains of its ticket (A11-92).
 *
 * MOVED OUT OF `queue/queue-entries-and-outcomes.ts` (HEY-154): the outcome file and ticket references read a declaration by this rule, and over a thousand tests load them, so with the rule in the
 * queue's entry module each of those tests loaded the whole queue for a four-line function. This file imports nothing. `queue/queue-entries-and-outcomes.ts` re-exports it, so the queue's
 * importers are unchanged.
 *
 * @module
 */

/**
 * The words `text` declares as what remains of a ticket, trimmed, or null for none: `text` is blank, or the brief's `<what remains>` placeholder. The outcome file and the pull request body read a
 * declaration by this one rule. PURE.
 */
export function declaredRemains(text: string): string | null {
  const remains = text.trim();
  return remains === "" || /^<.*>$/.test(remains) ? null : remains;
}
