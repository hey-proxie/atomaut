// @ts-check
/**
 * HEY-676: how long an agent waits for a processor on a full set of CPUs, and how long a check takes meanwhile. It makes runs with the checkout's own code (`scopeShell`, the CPU limits and the worker's
 * `commands-group.sh`), so the same file, run in a checkout of the merge base, measures how runs were made before. Every scope is in a slice inside the runs' slice, which the board does not list, and is pinned to the CPUs.
 *
 *     node scripts/trials/agent-wait.ts --cpus 0-3 --seconds 30 [--check "<command>"]
 *
 * One run has 4 busy bare commands and the stand-in of an agent, which sleeps 10 ms and works 3 ms; 3 more have 2 busy bare commands each. The check runs in a scope of the same slice at a check's weight, 25. Linux with systemd.
 */
import { main } from "./agent-wait-program.ts";

await main();
