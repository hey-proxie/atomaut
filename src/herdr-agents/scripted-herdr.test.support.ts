/** A herdr whose sync and async runners give the same answer and record their calls. */
import type { HerdrRun } from "../agents/herdr-agents.types.ts";

/**
 * One scripted herdr. Both runners record the calls they make.
 *
 * @param answer what a call gets: a string, or an error to throw
 */
export function scripted(answer: HerdrRun) {
  const calls: string[][] = [];
  const sync = (arguments_: string[]): string => { calls.push(arguments_); return answer(arguments_); };
  const later = async (arguments_: string[]): Promise<string> => { calls.push(arguments_); return answer(arguments_); };
  return { calls, sync, later };
}
