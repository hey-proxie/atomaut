// @ts-check
/** The `unlink` call that removes "`blocker` blocks `waiter`", worded once for every line that offers it. PURE. */
export const unlinkCall = (blocker: string, waiter: string): string => `unlink(key: "${blocker}", other: "${waiter}", kind: "blocks", reason: "<why>", confirm: true)`;
