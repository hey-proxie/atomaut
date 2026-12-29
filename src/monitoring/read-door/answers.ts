/** The shapes of the door's answers. PURE. */
import type { ReadAnswer, ReadLog } from "./door.types.ts";
import { hasSecretIn } from "./hidden.ts";

export const refusal = (status: number, error: string): ReadAnswer => ({ status, body: { error } });

/** A read that was answered: its window, the rest of its `body`, and what the log says of it, which is `log`. */
export function answered(body: Readonly<Record<string, unknown>>, log: ReadLog): ReadAnswer {
  return { status: 200, body: { since: log.sinceMs, until: log.untilMs, ...body, cut: log.cut }, log };
}

/** The failure `error` of the `store` as the door says it. A store's words may quote the query, so they pass the secret check too. */
export function storeFailure(store: "log" | "figure", error: unknown): ReadAnswer {
  const said = (error as Error).message;
  return refusal(502, `the ${store} store could not be read${hasSecretIn([said]) ? "" : `: ${said}`}`);
}
