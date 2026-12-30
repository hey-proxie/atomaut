// @ts-check
/** module: moving a ticket to a named state (`/state`) */
import { hasFeatures } from "../../../plugins/has-features.ts";
import type { Answer, Body } from "../index.types.ts";
import type { MovingDependencies, TrackerWriteDependencies } from "../tracker-write-route.types.ts";
import { decidedThen } from "./decided-write.ts";
import { commonRefusal, isLine, isText, REASON_CHARS, refuse, whoOf } from "./request-checks.ts";

/**
 * `POST /api/tracker/<KEY>/state` with `{ state, reason, who?, confirm }`: `Moved to <state>: <reason>` recorded in the Decisions, then the ticket moved.
 * @param dependencies what the routes write through
 * @param key the ticket's key, from the path
 * @param body the request's checked body
 */
export async function moveState(dependencies: TrackerWriteDependencies, key: string, body: Body): Promise<Answer> {
  const refusal = commonRefusal(body, `moving ${key}`)
    ?? (isLine(body.state) ? null : "state must be the name of a state of the ticket's team, on one line")
    ?? (isText(body.reason, REASON_CHARS) ? null : `reason must say why, in at most ${REASON_CHARS} characters`);
  if (refusal !== null) return refuse(400, refusal);
  const { source } = dependencies;
  if (!hasFeatures(source, "setState")) return refuse(400, `this instance's tracker cannot move a ticket to a named state: nothing was recorded or moved on ${key}`);
  const state = (body.state as string).trim();
  return decidedThen({ dependencies, key, decision: { text: `Moved to ${state}: ${(body.reason as string).trim()}`, ...whoOf(body) }, act: () => moveTicket({ ...dependencies, source }, key, state), refused: `did not move ${key} to ${state}` });
}

/** The tracker's answer to the move of `key` to `state` through `dependencies`, then the board told of it. A refused move rejects and tells nothing. */
async function moveTicket(dependencies: MovingDependencies, key: string, state: string): Promise<Record<string, unknown>> {
  const answered = await dependencies.source.setState(key, state);
  dependencies.moved?.(key.toUpperCase());
  return { ...answered };
}
