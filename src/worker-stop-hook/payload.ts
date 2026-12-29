/** What Claude Code pipes to the hook, and whether it is already continuing on this hook's own refusal. */
import { readFileSync } from "node:fs";

import type { HookPayload } from "../agents/worker-stop-hook.types.ts";
import { thrownFields } from "../lib/thrown.ts";
import type { PayloadReading } from "./payload.types.ts";

/**
 * Claude Code is already continuing because of this hook's last refusal. ONE definition, so the pure half and the entry honour it the same way. Allowed, so the hook can never be the loop by itself.
 * @param payload the hook's payload
 */
export const isContinuing = (payload: HookPayload): boolean => payload.stop_hook_active === true;

/**
 * The payload as the hook receives it. A body that is not a JSON object is NOT a refusal's licence and not a crash: the stop is allowed and the body is said.
 * @param text the payload as the hook received it
 * @returns the payload, or the reason it could not be read
 */
export function parsePayload(text: string): PayloadReading {
  try {
    return payloadOf(JSON.parse(text));
  } catch (error) {
    return { unreadable: String(thrownFields(error).message ?? error).split("\n", 1)[0] };
  }
}

function payloadOf(parsed: unknown): PayloadReading {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return { unreadable: "it is not a JSON object" };
  return { payload: { stop_hook_active: (parsed as HookPayload).stop_hook_active === true } };
}

/** What was piped in. No stdin at all is an empty payload, which `parsePayload` names. */
export function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}
