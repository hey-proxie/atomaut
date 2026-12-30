/** An order typed into its seat, idle or working, and what is recorded of it. */
import { ORG_SESSION } from "../herdr-agents/org-session.ts";
import { attempt } from "../lib/attempt.ts";
import { CONTEXT_ACTION } from "../ticket-mode/seat-prompt/context-window.ts";
import { readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import type { PromptOrder } from "./deliver-or-queue.types.ts";
import { EXIT } from "./exit-codes.ts";
import { recordDirectDelivery } from "./order-records.ts";
import { queueOrLose } from "./queue-order.ts";
import { repointedForReviewer } from "./reviewer-repoint/repointed-order.ts";
import { STANCE } from "./stance-declaration.ts";
import { deliveredText, PROMPT_REFUSED_PREFIX, promptWithContext, typePrompt } from "./terminal-prompt.ts";

/** What `prompt:session` tells its sender the window now is, per {@link CONTEXT_ACTION} (#3440): said of THIS delivery, never of the seat's kind. */
const CONTEXT_WORDS = Object.freeze({
  [CONTEXT_ACTION.KEPT]: "context kept (not cleared)",
  [CONTEXT_ACTION.COMPACTED]: "context compacted (not cleared; a summary of the window remains)",
  [CONTEXT_ACTION.CLEARED]: "on a cleared context",
});

export function promptDirect({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock, session }: PromptOrder): number {
  const { prompt } = repointedForReviewer({ session: label, prompt: text }, checkout);
  const { action, report } = promptWithContext(run, { label, text: prompt }, { ...(sender !== null && { sender }), sleep, contextRoot, clock, session });
  if (report?.startsWith(PROMPT_REFUSED_PREFIX)) return queueOrLose({ label, text, why: report, agents, path, stance, sender });
  recordDirectDelivery(path, { label, text, sender, cleared: action === CONTEXT_ACTION.CLEARED && !report, decision: stance === STANCE.DECISION });
  if (report) return reportRefusedClear(report);
  process.stdout.write(`PROMPTED ${label}, ${(CONTEXT_WORDS as Record<string, string>)[action]}\n`);
  return EXIT.OK;
}

function reportRefusedClear(report: string): number {
  process.stderr.write(`${report}\n`);
  return EXIT.REFUSED;
}

/**
 * Type the `order` into a working seat: one `agent prompt`, and never a `/clear` or `/compact`, which would wipe the work the message is about.
 * A prompt herdr refuses (the seat went `blocked` in between) is queued with its reason.
 */
export function promptLive(order: PromptOrder): number {
  const { run, label, text, agents, path, stance, sender, clock, session = ORG_SESSION } = order;
  const refusal = typePrompt({ run, session, label }, () => `${deliveredText({ label, text, sender }, { followUp: true })}${overtakenNote(label, path)}`);
  if (refusal !== null) return queueOrLose({ label, text, why: refusal, agents, path, stance, sender });
  clock?.recordOrder(label);
  recordDirectDelivery(path, { label, text, sender, cleared: false, decision: stance === STANCE.DECISION, live: true });
  process.stdout.write(`PROMPTED ${label} live, mid-turn\n`);
  return EXIT.OK;
}

/**
 * What a live order adds when orders queued before it are still to reach `label`: it overtakes them, and the seat must not take them for newer. An FYI
 * asks nothing and is not counted; a queue at `path` that cannot be read adds nothing.
 */
function overtakenNote(label: string, path: string): string {
  const read = attempt(() => readHandoffs(path).filter((entry) => entry.session === label && !entry.fyi).length);
  if (!read.ok || read.value === 0) return "";
  return `\n\n(${read.value} order(s) queued for you before this one have not reached you yet. They arrive later, and are older than this.)`;
}
