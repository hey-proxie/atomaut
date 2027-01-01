// @ts-check
/**
 * module: the reads each page of the board's sidebar sends from opening to its first interaction (HEY-42). PURE, with types only for imports, so the UI's check imports it.
 *
 * THE `loop-hour` CHECK JUDGES A PAGE BY THESE PATHS, since the instance times a read by its path and is told nothing of the page that sent it. `ui/src/shell/sidebar-reads.test.tsx` opens each page and holds the
 * table to what it sends, so a read added to a page fails there until it is named here. A path stands for every read of it, whatever its query, except the plugins' forced re-check (`?check`), which is timed apart.
 */
import type { SidebarPage } from "./index.types.ts";

/** `/api/pick` is read for the words of an empty list only. */
const EMPTY_LIST_READ = "/api/pick";

/** What the shell reads on every page. `/api/connections` is left out: `ticket:ui` answers it, so the instance cannot time it. `/api/health` is no page's read (`request-thread.ts`). */
const SHELL_READS = ["/api/config", "/api/queue", "/api/writer", "/api/tickets", "/api/parents", "/api/projects", "/api/people"] as const;

/** The shell's reads and `more`, those a page sends besides. PURE. */
const withShell = (...more: readonly string[]): readonly string[] => [...SHELL_READS, ...more];

/** A section of Settings reads the plugins too, for the attention badge of its sub-navigation. */
const SETTINGS_READS = ["/api/settings", "/api/plugins"] as const;

/** Reads a page sends that `loop-hour` does not time it by: `/api/retro` (HEY-636) waits on the code host for up to 15 s, and the Outcomes page is drawn without it. Work it does on the event loop is judged by the loop half. */
export const UNTIMED_READS: ReadonlySet<string> = new Set(["/api/retro"]);

/** The reads a page sends whenever it opens and the shell does not: what tells a visit to it from the reads every page makes. Tickets has none, since what it reads on each visit is the shell's. */
export const PAGE_OWN_READS: Readonly<Record<SidebarPage, readonly string[]>> = {
  Tickets: [],
  Runs: ["/api/interventions", "/api/flakes", "/api/ci-weeks", "/api/filings"],
  Outcomes: ["/api/outcomes", "/api/retro"],
  Lessons: ["/api/lessons"],
  "Settings, Models": SETTINGS_READS,
  "Settings, Workers": SETTINGS_READS,
  "Settings, Machine": SETTINGS_READS,
  Plugins: SETTINGS_READS,
};

export const SIDEBAR_PAGE_READS: Readonly<Record<SidebarPage, readonly string[]>> = {
  Tickets: withShell(EMPTY_LIST_READ),
  Runs: withShell(...PAGE_OWN_READS.Runs),
  Outcomes: withShell(...PAGE_OWN_READS.Outcomes),
  Lessons: withShell(...PAGE_OWN_READS.Lessons),
  "Settings, Models": withShell(...SETTINGS_READS),
  "Settings, Workers": withShell(...SETTINGS_READS),
  "Settings, Machine": withShell(...SETTINGS_READS),
  Plugins: withShell(...SETTINGS_READS),
};
