/** What the door's two reads of the log store share: the post that keeps whole rows. */
import type { StorePost } from "../../../ticket-mode/failure-alerts/errors.types.ts";
import type { DoorLimits, WholeRows } from "../door.types.ts";
import { postedToStore } from "../store.ts";

/** A post within `limits` that keeps whole rows only of an answer the door stopped reading. It remembers whether the last answer was stopped, and whether any was. */
export function wholeRows(limits: DoorLimits): WholeRows {
  let isStopped = false;
  let hasEverStopped = false;
  const post: StorePost = async (url, body, signal) => {
    const answer = await postedToStore({ url, body, signal, limits });
    isStopped = answer.isStopped;
    hasEverStopped ||= isStopped;
    return isStopped ? { response: answer.response, text: answer.text.slice(0, answer.text.lastIndexOf("\n") + 1) } : answer;
  };
  const cut = (): string[] => (hasEverStopped ? [`the store's answer was over ${limits.storeBytes / (1024 * 1024)} MB: its first whole rows are kept`] : []);
  return { post, isStopped: () => isStopped, cut };
}
