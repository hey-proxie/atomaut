// @ts-check
/** The specs a plan's `Observe:` field can name, as the plan writes them. */

/** The specs, as a plan writes them: the kind, then its one argument. */
export const OBSERVE_FORMS = [
  "sweep-ticket [<repo>:<package>]", "review <pull request URL>", "queue-merge <owner/repo>", "wake [fleetJob|ciRun|pullRequest|ticket]",
  "run-log <event kind> [<text>]", "merge-queue <owner/repo> [<failed job>]", "ci-history <owner/repo> <workflow> [<branch>]", "doctor <host> <check>", "release-assets <owner/repo> <asset> [<count>]", "stack-merge <owner/repo>", "ci-total", "loop-hour",
] as const;
