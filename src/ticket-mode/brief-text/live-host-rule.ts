/**
 * module: why a worker's shell names the live host file and how it runs tests with that so, said once and quoted by the worker brief and the shipped house notes (HEY-74)
 *
 * A WORKER KEEPS `ATOMAUT_HOST`, AND THE BRIEF SAYS WHY: the board sets it to its own live host file (HEY-258). The runner is what makes it harmless to a repository's
 * own suite (`src/test-host/test-host.ts`); what is left is a script or a test a worker runs by hand, which only the worker can keep away from the live file.
 */

/** What a worker is told about the live host file its shell names. */
export const LIVE_HOST_RULE = "Your shell's `ATOMAUT_HOST`, when it is set, names this machine's live host file, and through it the live project's settings. "
  + "You have it because the board sets `ATOMAUT_HOST` to its live host file in your run's Claude Code settings, and names the same file as `ATOMAUT_TICKET_HOST`. Leave both set for the `agent-org` commands this brief names. "
  + "Run a repository's tests only through its own runner (atomaut's lays a fixture host and ignores yours), and run a test file of atomaut's by hand only as `node --import ./src/test-host/test-host-setup.ts --test <file>`. "
  + "Never run a script or a test of your own that writes a declaration (`host.json`, `project.json`) with either variable as it is: point both at a fixture host in a temporary directory first. "
  + "Unsetting them is not enough, because the tool then finds the live file by other routes.";
