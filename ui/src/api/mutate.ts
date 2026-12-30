import type { Answer } from "./answer.types.ts";
import { sendRequest } from "./request.ts";
import type { Target } from "./request.types.ts";

/**
 * Every change to an instance goes through here: a `POST`, answered as data. A refusal comes back as the server's own sentence (`{ ok: false, refusal }`),
 * never thrown, so a page shows the backend's real words.
 * @param target the instance to change
 * @param path the API path to post to
 * @param body the JSON sent with the POST, when there is one
 */
export function mutate<T>(target: Target, path: string, body?: unknown): Promise<Answer<T>> {
  return sendRequest<T>(target, { method: "POST", path, body });
}
