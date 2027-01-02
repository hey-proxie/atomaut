/**
 * The read routes of the instance that a run times, and which of them the board thread answers.
 */

/** The pull request this script reads through the board's code host (A11-477): the throwaway host's `gh` refuses it, and the refusal is timed like any answer. */
const PULL_RECORD_READ = "/api/pulls/record?pull=https%3A%2F%2Fgithub.com%2Fa11ign%2Flab%2Fpull%2F7";

/** The board's own log (A11-478): its fill lines of the hour before this script loaded, as `board_log {kind: "fill"}` reads them. Where the throwaway host has no journal, the 502 is timed all the same. */
const BOARD_LOG_READ = `/api/board-log?since=${Date.now() - 3_600_000}&kind=fill`;

/** The host's health (A11-478): its load, cores, services and update status. */
const HOST_READ = "/api/host";

const ERRORS_READ = `/api/monitoring/errors?since=${Date.now() - 3_600_000}`;

/** One host's stored lines (HEY-582), as `ticket:journal` searches them. The throwaway host has no store, and the refusal is timed like any answer. */
const JOURNAL_READ = `/api/monitoring/journal?host=agents&match=error&since=${Date.now() - 3_600_000}`;

/** The stored log lines (HEY-592), as the `monitoring` tool reads them. The throwaway host has no store, and the refusal is timed like any answer. */
const MONITORING_READ = "/api/monitoring/read?kind=lines";

/** What happened to the runs in the hour before this script loaded, as `check_in` reads it. */
const RUN_CHANGES_READ = `/api/run-changes?since=${Date.now() - 3_600_000}`;

/** The pull requests a person handed the board, as `follow_pr` lists them. */
const FOLLOWED_READ = "/api/pulls/followed";

/** The pull requests the board holds and what each waits for (HEY-679), from its record. */
const HELD_READ = "/api/pulls/held";

/** The approved pull requests the queue will not take (HEY-396), as `check_in` reads them. The throwaway host's `gh` refuses, and the refusal is timed like any answer. */
const UNQUEUED_READ = "/api/pulls/unqueued";

/** The host's budget (HEY-143), as the `budget` tool reads it. */
const BUDGET_READ = "/api/budget";

/** The end of a run's terminal (A11-479), as `pane {key}` reads it. Where the throwaway board has no run of the key, the 404 is timed all the same. */
const PANE_READ = "/api/pane?key=NBF-1&lines=40";

/** The address of the board's page (A11-480), as `pair_code` reads it before it asks the page for a code. */
const PAGE_ADDRESS_READ = "/api/page-address";

/** A host setting by dotted path (A11-504), as `config {path}` reads it: the Settings page's rows under the path, masked. */
const SETTINGS_KEYS_READ = "/api/settings/keys?path=tickets";

/** The host's doctor (A11-504), as `doctor` reads it. The reads of one run share one doctor child (`sharedDoctor`); one that takes past the read's limit counts as that long with no answer. */
const DOCTOR_READ = "/api/doctor";

/** One file of a repository through the board's code host (A11-505), as `repo_file {repo: "lab", path: "README.md"}` reads it. The throwaway host's `gh` refuses it, and the refusal is timed like any answer. */
const REPO_FILE_READ = "/api/repo-file?repo=lab&path=README.md";

/**
 * Every read route of the instance, and its health: each `GET /api/*` route of `server.ts` and its route modules, and the Assignee scope's page of `/api/tickets`.
 * `loop-load-routes.test.ts` holds this list to the routes the source answers. On this throwaway host `/api/people`, `/api/projects`, `/api/search`, `/api/tickets` and its scope and project pages answer an
 * error, since its tracker is offline (and `/api/pulls/record`, A11-477, since its `gh` is), and are timed all the same: a refusal waits behind a held loop as long as any answer.
 */
export const ROUTES = ["/api/config", "/api/settings", "/api/plugins", "/api/pick", "/api/people", "/api/projects", "/api/search?q=queue", "/api/tickets", "/api/tickets?assignee=me", "/api/tickets?project=web", "/api/parents", "/api/queue", "/api/writer",
  "/api/session-asks", "/api/board-signals", "/api/filings", "/api/unrouted-waits", "/api/health", "/api/interventions", "/api/flakes", "/api/ci-weeks", "/api/outcomes", "/api/suggestion?keys=NBF-1",
  PULL_RECORD_READ, BOARD_LOG_READ, HOST_READ, BUDGET_READ, PANE_READ, PAGE_ADDRESS_READ, SETTINGS_KEYS_READ, DOCTOR_READ, REPO_FILE_READ, ERRORS_READ, JOURNAL_READ, MONITORING_READ, RUN_CHANGES_READ, FOLLOWED_READ, HELD_READ, UNQUEUED_READ];

/**
 * The GET routes the board thread answers (A11-282): `/api/session-asks` marks each check it lists as sent, a change to the checks file, whose one writer is the board thread, and `/api/board-signals` (A11-533) and `/api/filings` (HEY-160) are answered beside it; and
 * `/api/pulls/record` (A11-477) reads one pull request through the board's code host, whose plugins are the board thread's (`mcp-routes.ts`), and `/api/board-log` and `/api/host` (A11-478) and `/api/pane` (A11-479) and `/api/page-address` (A11-480) and `/api/settings/keys` and `/api/doctor` (A11-504) and `/api/repo-file` (A11-505) and `/api/budget` (HEY-143) and `/api/monitoring/errors` (HEY-289) and `/api/monitoring/journal` (HEY-582) and `/api/monitoring/read` (HEY-592) and `/api/run-changes` and `/api/pulls/held` (HEY-679) and `/api/pulls/unqueued` (`check_in`) are answered there too. They are
 * timed and shown, and held to no bound: they wait while the board thread is held, as every write does. A session reads them, never a board page.
 */
export const BOARD_THREAD_ROUTES: readonly string[] = ["/api/session-asks", "/api/board-signals", "/api/filings", PULL_RECORD_READ, BOARD_LOG_READ, HOST_READ, BUDGET_READ, PANE_READ, PAGE_ADDRESS_READ, SETTINGS_KEYS_READ, DOCTOR_READ, REPO_FILE_READ, ERRORS_READ, JOURNAL_READ, MONITORING_READ, RUN_CHANGES_READ, FOLLOWED_READ, HELD_READ, UNQUEUED_READ];
