/**
 * HEY-426: the codes herdr 0.9.3 refuses `agent prompt` with, and what each leaves of the text. A refusal is info only where herdr is waiting for the agent AND the sender sends the text again; every other one is an error. PURE.
 * @module
 */
import { levelLine } from "../lib/text/level-line.ts";
import type { PromptRefusal, ThrownRefusal } from "./prompt-refusals.types.ts";

/** Each code, read from herdr's source. A code not listed here is an error until someone says what it means. */
export const PROMPT_REFUSALS: Readonly<Record<string, PromptRefusal>> = {
  agent_blocked: "waiting",
  agent_not_ready: "waiting",
  agent_not_found: "failed",
  pane_not_found: "failed",
  agent_target_ambiguous: "failed",
  empty_agent_prompt: "failed",
  invalid_request: "failed",
  agent_prompt_failed: "failed",
  timeout: "failed",
  server_not_running: "failed",
  server_unavailable: "failed",
  agent_prompt_stalled: "failed",
  agent_not_running: "failed",
  agent_not_idle: "failed",
};

/**
 * The `sentence` a sender that sends its text again logs for `refusal`: it states info where herdr is only waiting, and is otherwise unchanged.
 * @param sentence the sender's own line
 * @param refusal herdr's reason, or the error the call threw
 */
export function atRefusalLevel(sentence: string, refusal: unknown): string {
  return isWaitingRefusal(refusal) ? levelLine(sentence, "info") : sentence;
}

/**
 * Whether `refusal` says herdr is only waiting for the agent. A refusal in herdr's JSON is judged by its `code` alone, any other text by the whole codes it names. A failed program's own message says nothing: it quotes the text that was sent.
 * @param refusal herdr's refusal, as written or cut short, the reason taken from it, or the error the call threw
 */
export function isWaitingRefusal(refusal: unknown): boolean {
  const said = refusalText(refusal);
  if (said.startsWith("Command failed:")) return false;
  const code = /"code":"(?<code>\w+)"/.exec(said)?.groups?.code;
  const named = code === undefined ? (said.match(/\w+/g) ?? []) : [code];
  return named.some((word) => PROMPT_REFUSALS[word] === "waiting");
}

/** What herdr said in `refusal`: its stderr and stdout, or the message of an error that has neither. */
function refusalText(refusal: unknown): string {
  if (typeof refusal === "string") return refusal;
  const { stderr = "", stdout = "", message = "" } = (refusal ?? {}) as ThrownRefusal;
  const said = `${String(stderr)}\n${String(stdout)}`.trim();
  return said === "" ? String(message) : said;
}
