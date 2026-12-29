/** What the door's two reads of the log store share: the post that keeps whole rows, and how a failure is said. */
import type { StorePost } from "../../ticket-mode/failure-alerts/errors.types.ts";
import { refusal } from "./answers.ts";
import type { DoorLimits, ReadAnswer, WholeRows } from "./door.types.ts";
import { hasSecretIn } from "./hidden.ts";
import { postedToStore } from "./store.ts";

/** A post within `limits` that keeps whole rows only of an answer the door stopped reading. It remembers whether the last answer was stopped, and whether any was. */
export function wholeRows(limits: DoorLimits): WholeRows {
  let isStopped = false;
  let wasEver = false;
  const post: StorePost = async (url, body, signal) => {
    const answer = await postedToStore({ url, body, signal, limits });
    isStopped = answer.isStopped;
    wasEver ||= isStopped;
    return isStopped ? { response: answer.response, text: answer.text.slice(0, answer.text.lastIndexOf("\n") + 1) } : answer;
  };
  const cut = (): string[] => (wasEver ? [`the store's answer was over ${limits.storeBytes / (1024 * 1024)} MB: its first whole rows are kept`] : []);
  return { post, isStopped: () => isStopped, cut };
}

/** The store failure `error` as the door says it. The store's words may quote the query, so they pass the secret check too. */
export function storeFailure(error: unknown): ReadAnswer {
  const said = (error as Error).message;
  return refusal(502, `the log store could not be read${hasSecretIn([said]) ? "" : `: ${said}`}`);
}
