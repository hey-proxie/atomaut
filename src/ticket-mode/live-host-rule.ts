/**
 * module: why a worker's shell names the live host file and how it runs tests with that so, said once and quoted by the worker brief and the shipped house notes (HEY-74)
 *
 * A WORKER KEEPS `AGENT_ORG_HOST`, AND THE BRIEF SAYS WHY, because the board cannot take it away. The runner is what makes it harmless to a repository's
 * own suite (`src/test-host.ts`); what is left is a script or a test a worker runs by hand, which only the worker can keep away from the live file.
 */

/** What a worker is told about the live host file its shell names. */
export const LIVE_HOST_RULE = "Your shell's `AGENT_ORG_HOST`, when it is set, names this machine's live host file, and through it the live project's settings. "
  + "You have it because the machine's profile sets it and the board cannot take it out of a run's shell: a profile's `export` replaces what the board gives a pane (measured 2026-10-13, `worktree-command.ts`), "
  + "so the board gives your run its host as `AGENT_ORG_TICKET_HOST` instead. Leave both set for the `agent-org` commands this brief names. "
  + "Run a repository's tests only through its own runner (agent-org's lays a fixture host and ignores yours), and run a test file of agent-org's by hand only as `node --import ./src/test-host-setup.ts --test <file>`. "
  + "Never run a script or a test of your own that writes a declaration (`host.json`, `project.json`) with either variable as it is: point both at a fixture host in a temporary directory first. "
  + "Unsetting them is not enough, because the tool then finds the live file by other routes.";
