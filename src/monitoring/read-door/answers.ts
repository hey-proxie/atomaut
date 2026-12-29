/** The shapes of the door's answers. PURE. */
import type { ReadAnswer, ReadLog } from "./door.types.ts";

export const refusal = (status: number, error: string): ReadAnswer => ({ status, body: { error } });

/** A read that was answered: its window, the rest of its `body`, and what the log says of it, which is `log`. */
export function answered(body: Readonly<Record<string, unknown>>, log: ReadLog): ReadAnswer {
  return { status: 200, body: { since: log.sinceMs, until: log.untilMs, ...body, cut: log.cut }, log };
}
