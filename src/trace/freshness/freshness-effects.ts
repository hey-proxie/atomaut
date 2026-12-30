import type { LogLine } from "../index.types.ts";
import type { Effects } from "./freshness-effects.types.ts";

/** The standing row the incident is posted on (`fleet-watch`'s record, as `fleet-gated-nightly.ts` posts on its own), and the seat that owns the store. */
export const INCIDENT_ROW = "928";
export const OWNER_SEAT = "orchestrator";
/** How long the comment may take: a hung GitHub must not hold the unit past its next firing. */
const COMMENT_TIMEOUT_MS = 60_000;
/** The name the order is attributed to: a host unit is not a session, and an order with no sender is counted as an unidentified caller (the proxy for a chairman correction). */
export const SENDER = "a11ign-trace-ingest.service";

/**
 * The two effects against the real host: a comment through the routed `gh` (the account the unit declares), and `prompt:session`'s own delivery. Everything they need is
 * imported when one runs, inside `isLanded`, so a declaration that cannot be read is a refused effect and the check itself has already been made and printed. `log` is where the
 * check's own lines go. Exported for its own test.
 */
export function hostEffects(log: LogLine): Effects {
  return { log, comment: commentOnIncidentRow, order: orderOwnerSeat };
}

async function commentOnIncidentRow(body: string) {
  const { homeProjectDeclaration } = await import("../../project/project-config.ts");
  const { rows } = await import("../../plugins/rows.ts");
  const repository = homeProjectDeclaration().tracker[0].repo;
  try {
    rows().commentOnRowByInput({ repo: repository, number: INCIDENT_ROW, body, timeoutMs: COMMENT_TIMEOUT_MS });
  } catch (error) {
    throw new Error(`comment on ${repository}#${INCIDENT_ROW}: ${String((error as Error).message).trim()}`, { cause: error });
  }
}

/** `text` sent with `STANCE.ORDER`: a real order that wakes its seat and asks for no answer. An undeclared or FYI order to a lead seat never wakes it (`deliverOrQueue`), which an incident must. Throws when the seat could not take it, so the next firing sends it again. */
async function orderOwnerSeat(text: string) {
  const { defaultRun } = await import("../../sessions/prompt-session-program.ts");
  const { STANCE } = await import("../../prompt-session/stance-declaration.ts");
  const { promptOrQueue } = await import("../../prompt-session/deliver-or-queue.ts");
  const { EXIT } = await import("../../prompt-session/exit-codes.ts");
  const { handoffQueuePath, ledgerPathFrom } = await import("../../ticket-mode/seat-prompt/handoff-queue.ts");
  const { readAgents } = await import("../../agents/herdr-agents.ts");
  const { factOf } = await import("../../lib/unreadable.ts");
  const code = promptOrQueue({ run: defaultRun, label: OWNER_SEAT, text, agents: factOf(readAgents({ run: defaultRun }), "herdr did not say which seats exist"), path: handoffQueuePath(ledgerPathFrom(process.argv)), stance: STANCE.ORDER, sender: SENDER });
  if (code !== EXIT.OK) throw new Error(`prompt:session refused the order to ${OWNER_SEAT} (exit ${code}); nothing holds it`);
}
