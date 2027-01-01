// @ts-check
/** What herdr's answers about its panes name. PURE. */

/** The pid of the shell herdr's `pane process-info` answer, `processInfo`, names, or null. PURE. */
export function shellPidOf(processInfo: string): number | null {
  const pid = parsed(processInfo)?.result?.process_info?.shell_pid;
  return Number.isSafeInteger(pid) && Number(pid) > 0 ? Number(pid) : null;
}

/** The ids of the panes herdr's `pane list` answer, `paneListAnswer`, names. PURE. */
export function paneIdsOf(paneListAnswer: string): string[] {
  const panes = parsed(paneListAnswer)?.result?.panes;
  return Array.isArray(panes) ? panes.flatMap((pane) => (typeof pane?.pane_id === "string" ? [pane.pane_id] : [])) : [];
}

/** What `answer` holds, or null for one that does not parse. PURE. */
function parsed(answer: string) {
  try {
    return JSON.parse(answer);
  } catch {
    return null;
  }
}
