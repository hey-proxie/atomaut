// @ts-check
/** module: herdr's `agent start` of the seat, tried again while the new pane's shell is not ready */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isPaneShellNotReady } from "../../pool-start/pool-start.ts";

/** How long `agent start` is waited for: herdr waits on Claude's start, and a slow one has been measured past 30 s. */
const START_MS = 90_000;

/** herdr refuses an agent start until the new pane's shell is at its prompt: the start is tried again this often, this many times. */
const SHELL_TRY_MS = 500;
const SHELL_TRIES = 30;

/**
 * Run herdr's `agent start` for `commandArguments`, trying again while the pane's shell is not ready. Null when it started; else what herdr refused with.
 * @param context the pool's context, which asks herdr and waits
 * @param commandArguments the arguments of the start
 */
export async function startAgent(context: PoolContext, commandArguments: string[]): Promise<unknown> {
  let refused = await tryStart(context, commandArguments);
  for (let attempt = 1; refused !== null && isPaneShellNotReady(refused) && attempt < SHELL_TRIES; attempt++) {
    await context.wait(SHELL_TRY_MS);
    refused = await tryStart(context, commandArguments);
  }
  return refused;
}

/**
 * One `agent start`: null when herdr started it, else what it refused with.
 * @param context the pool's context, which asks herdr and waits
 * @param commandArguments the arguments of the start
 */
async function tryStart(context: PoolContext, commandArguments: string[]): Promise<unknown> {
  try {
    await context.herdrAsync(commandArguments, START_MS);
    return null;
  } catch (error) {
    return error;
  }
}
