/**
 * Imports nothing, on purpose: `work-gate/pr-orders.ts` imports the work gate, and the hand-fix ledger's writers must stay out of the work gate, so a leaf that imported it back would make a cycle.
 */

/**
 * THE LOGIN A DEPENDENCY BOT OPENS A PULL REQUEST AS (#4624). `gh pr list --json author` spells Dependabot `app/dependabot` (measured on
 * a11ign/a11ign#4470), the REST API `dependabot[bot]`, and a GraphQL `Bot` node plain `dependabot`: all three are the same author. Renovate is
 * named too, because ADR 0041 keeps it as the fallback and the day it is switched on must not reopen this class.
 */
export const DEPENDENCY_BOT_LOGIN = /^(?:app\/)?(?:dependabot|renovate)(?:\[bot\])?$/i;
