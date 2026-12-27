/** The gate's reads of the open rows: the unconditional `issue list`, and the conditional read that is kept while the REST listing is unchanged. */

/** How many open rows `readOpenRows` asks the code host for (`openRowsOf`, once: `packaging/work-gate.test.ts` pins that the gate asks at this limit and asks once); a list that comes back this long may have been cut, and answers nothing a narrower list could be taken from. A drift between the two turns the fold off, which `work-gate.test.ts` (1a) reads. */
export const OPEN_ROWS_LIMIT = 500;
