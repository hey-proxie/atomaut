/**
 * What a plugin says a service answered a failed call, made safe to write (HEY-692): a line that holds a secret is left out whole, and any other is cut. It is done here because a plugin imports core's types
 * only, and the outside client is in the pages' bundle, which imports no `node:` module.
 * @module
 */
import { hasSecret } from "../../monitoring/secret-text.ts";
import type { CallOptions, ProgramExit } from "../../ticket-mode/outside-calls/outside-client.types.ts";

/** The most of a service's line that is kept. */
export const MESSAGE_MAX = 200;

/** `options` of an outside call whose exit carries only a safe message; as they are for a call that reads no exit. PURE. */
export function withSafeRefusal<T>(options: CallOptions<T> | undefined): CallOptions<T> | undefined {
  const exitOf = options?.exitOf;
  if (exitOf === undefined) return options;
  return { ...options, exitOf: (value) => safeExit(exitOf(value)) };
}

/** `exit` with its refusal's message safe. The line is judged whole and cut after, so no secret is cut into a text no pattern knows. PURE. */
function safeExit(exit: ProgramExit | undefined): ProgramExit | undefined {
  if (exit?.refusal === undefined) return exit;
  const { message } = exit.refusal;
  const safe = hasSecret(message) ? "message left out: it held a secret" : message.slice(0, MESSAGE_MAX);
  return { ...exit, refusal: { ...exit.refusal, message: safe } };
}
