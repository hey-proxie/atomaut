// @ts-check
/** The lock under which one call at a time starts or stops a process of a ticket. */
import { join } from "node:path";

import type { ProcessDependencies } from "../command.types.ts";
import type { Lock } from "../machine.types.ts";
import type { Owned } from "../owner.types.ts";
import { RefusalError } from "./refusal.ts";
import type { Task } from "./ticket-lock.types.ts";

/** How long a call waits for another that starts or stops a process of the same ticket: longer than a unit takes to end. */
const LOCK_MS = 25_000;
const LOCK_LOOK_MS = 200;

/**
 * Do `act` while no other call over `deps` starts or stops a process of the ticket `owned`: each checks what lives before it writes.
 * @param dependencies the machine and the streams the command uses
 */
export async function withTicketLock<T>(dependencies: ProcessDependencies, owned: Owned, act: Task<T>): Promise<T> {
  const lock = await lockOf(dependencies, join(owned.ticketDir, "processes.lock"));
  try {
    return await act();
  } finally {
    lock.release();
  }
}

/** The lock at `path` of `machine`, once its holder lets it go. THROWS {@link RefusalError} when it does not in {@link LOCK_MS}. */
async function lockOf({ machine }: ProcessDependencies, path: string): Promise<Lock> {
  const until = machine.now() + LOCK_MS;
  let lock = machine.lock(path);
  while ("holder" in lock && machine.now() < until) {
    await machine.wait(LOCK_LOOK_MS);
    lock = machine.lock(path);
  }
  if ("holder" in lock) throw new RefusalError(`another \`atomaut process\` of this ticket is starting or stopping one (pid ${lock.holder}): try again when it is done`);
  return lock;
}
