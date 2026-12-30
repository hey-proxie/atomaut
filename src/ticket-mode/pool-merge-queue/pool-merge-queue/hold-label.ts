// @ts-check
/** Sets and lifts the label that holds a pull request from the arm bot, and says why it could not. */
import { attemptAsync } from "../../../lib/attempt.ts";
import { isUnreadable } from "../../../lib/unreadable.ts";
import { recordHoldEnd } from "../../merge-holds/ends.ts";
import { boardHoldOn } from "../../merge-holds/store.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import type { HoldCall } from "./hold-label.types.ts";

/**
 * Why the pull request could not be held from the arm bot, or null once it is.
 * @param context the pool's context, with the code host
 * @param url the address of the pull request
 */
export const holdRefusal = (context: PoolContext, url: string): Promise<string | null> => refusalOf(context, (holdFromQueue) => holdFromQueue(url, true), "the label is still off");

/**
 * Ask the code host to change the pull request's hold. Returns why it could not, or null once the label is as asked: a refusal is the board's to say, never a throw.
 * @param context the pool's context, with the code host
 * @param call the code host's call that sets the hold
 * @param stillSo what is said when the label is not as asked
 */
async function refusalOf(context: PoolContext, call: HoldCall, stillSo: string): Promise<string | null> {
  const { holdFromQueue } = context.codeHost;
  if (holdFromQueue === undefined) return "the code host cannot hold a pull request";
  const asked = await attemptAsync(() => call(holdFromQueue));
  if (!asked.ok) return messageOf(asked.error);
  return asked.value ? null : stillSo;
}

/**
 * Why the pull request's hold could not be lifted, or null once it is.
 * @param context the pool's context, with the code host
 * @param url the address of the pull request
 */
const releaseRefusal = (context: PoolContext, url: string): Promise<string | null> => refusalOf(context, (holdFromQueue) => holdFromQueue(url, false), "the label is still on");

/**
 * {@link releaseRefusal} of the pull request at `url` through `context`, but with nothing asked while a round or a person holds it (HEY-305): the label stays until the sweep lifts it. A record that cannot be read refuses, so the next watch asks again.
 * @param context the pool's context, with the code host
 * @param url the address of the pull request
 */
export async function releaseUnlessHeld(context: PoolContext, url: string): Promise<string | null> {
  const held = boardHoldOn(context.settings.stateDir, url);
  if (isUnreadable(held)) return held.unreadable;
  if (held) return null;
  const why = await releaseRefusal(context, url);
  if (why === null) await recordHoldEnd(context.settings.stateDir, { url, at: context.now() });
  return why;
}
