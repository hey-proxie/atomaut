/** The restart of the services that ran, held for runs that are starting. */

import type { ServiceName } from "../../service.ts";
import type { UpdateDependencies } from "../index.types.ts";

export function migrateAndRestart(dependencies: UpdateDependencies, running: readonly ServiceName[]): void {
  const migrated = dependencies.migrate();
  sayMigrated(dependencies, migrated);
  if (migrated.length === 0) return;
  waitForStarts(dependencies, running);
  restartRunning(dependencies, running);
}

/**
 * Says what the migration rewrote.
 * @param dependencies the output the lines are said to
 * @param migrated the lines the migration answered
 */
export function sayMigrated(dependencies: UpdateDependencies, migrated: readonly string[]): void {
  for (const line of migrated) dependencies.out.log(`atomaut update: ${line}`);
}

/** How often the runs that are starting are counted again while the restart waits for them (A11-294). */
export const STARTING_POLL_MS = 5000;
/** The longest the restart of the instance waits for the runs that are starting (A11-294): two minutes, after which it restarts and the board puts those runs back on its queue. */
export const STARTING_WAIT_MS = 120_000;
const MS_PER_SECOND = 1000;

/**
 * Hold the restart of the instance until no run is `starting`, for at most {@link STARTING_WAIT_MS} (A11-294). A run still starting has no agent open, and the board that restarts puts it back on its queue, so this only
 * saves it the start. A queue that cannot be read waits for nothing, and the wait is said in a line.
 * @param dependencies what counts the starting runs and pauses
 * @param running the services that ran before the move
 */
export function waitForStarts(dependencies: UpdateDependencies, running: readonly ServiceName[]): void {
  if (!running.includes("instance")) return;
  const startingNow = (): number => dependencies.startingRuns() ?? 0;
  let starting = startingNow();
  if (starting === 0) return;
  dependencies.out.log(`atomaut update: ${countedRuns(starting)} starting, so the restart of the instance waits for ${starting === 1 ? "it" : "them"}, for at most ${STARTING_WAIT_MS / MS_PER_SECOND} seconds`);
  for (let waited = 0; starting > 0 && waited < STARTING_WAIT_MS; waited += STARTING_POLL_MS) {
    dependencies.pause(STARTING_POLL_MS);
    starting = startingNow();
  }
  if (starting > 0) dependencies.out.log(`atomaut update: ${countedRuns(starting)} still starting after ${STARTING_WAIT_MS / MS_PER_SECOND} seconds, so the instance restarts and the board queues ${starting === 1 ? "it" : "them"} again`);
}

function countedRuns(count: number): string {
  return `${count} ${count === 1 ? "run is" : "runs are"}`;
}

/**
 * Restart the services that ran, so they run the version `current` names. The terminal and herdr are not among them: the terminal runs herdr web UI's code, herdr runs in its own service, and the auto-update timer is what runs this command.
 * @param dependencies what restarts the services
 * @param running the services that ran before the move
 */
export function restartRunning(dependencies: UpdateDependencies, running: readonly ServiceName[]): void {
  for (const name of running) dependencies.out.log(restartOrLeave(dependencies, name));
}

/** Restart the service `name` with `dependencies`, unless it restarts itself at a quiet moment; the line that says which. */
function restartOrLeave(dependencies: UpdateDependencies, name: ServiceName): string {
  if (dependencies.restartsItself(name)) return `left the ${name} service running: it restarts itself on the version above at its next quiet moment, so a conversation is not cut`;
  dependencies.restart(name);
  return `restarted the ${name} service so it runs the version above`;
}
