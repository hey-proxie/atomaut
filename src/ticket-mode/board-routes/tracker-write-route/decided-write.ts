// @ts-check
/** module: a tracker write recorded in the ticket's Decisions first, and made only once it is recorded */
import { firstLine, recordDecision } from "../../decisions/decision-route.ts";
import type { Answer } from "../index.types.ts";
import type { ActedWrite, DecidedWrite, RecordedDecision } from "../tracker-write-route.types.ts";
import { refuse } from "./request-checks.ts";

/**
 * The decision recorded in `key`'s Decisions, then `act`: what the decision route refused, else what `act` answered, else the tracker's refusal, saying the decision was written.
 * The person's decision is recorded before the write, so when recording it fails nothing acts.
 * @param write what the routes write through (dependencies), the ticket's key, the Decisions entry to record (decision: its text, and the name it is recorded under), the tracker write made once the decision is recorded (act), and the sentence that says the tracker did not make the write (refused)
 */
export async function decidedThen(write: DecidedWrite): Promise<Answer> {
  const { dependencies, key, decision, act, refused } = write;
  const [status, written] = await recordDecision(dependencies, key, decision);
  if (status !== 200) return [status, written];
  const { heading } = written as RecordedDecision;
  return actedAnswer({ key, heading, act, refused });
}

async function actedAnswer({ key, heading, act, refused }: ActedWrite): Promise<Answer> {
  try {
    return [200, { key, heading, ...(await act()) }];
  } catch (error) {
    return refuse(502, `the decision was recorded in ${key}'s Decisions under "${heading}", but the tracker ${refused}: ${firstLine(error)}`);
  }
}
