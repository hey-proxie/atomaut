/** hc's refusals in herdr's words, on `stderr`, where the board's callers read them (HEY-698). */
import { HcRefusedError } from "../client/errors.ts";
import type { Worded } from "./index.types.ts";

/** What is thrown when the board says no, or hc did: `message`, with the `word` herdr would have said and the `cause`. */
export const refused = (message: string, word: string, cause?: unknown): Error =>
  Object.assign(new Error(message, { cause }), { stderr: JSON.stringify({ error: { code: word, message } }) });

export const isWord = (error: unknown, word: string): boolean => String((error as Worded).stderr).includes(`"code":"${word}"`);

/** The error to pass on for `error` of a call on a run's terminal: `gone` is the word for a terminal that is no longer there. */
export function inHerdrWords(error: unknown, gone: string): unknown {
  if (!(error instanceof HcRefusedError)) return error;
  if (error.kind === "not_found" || error.kind === "finished") return refused(error.message, gone, error);
  if (error.kind === "blocked") return refused(error.message, "agent_blocked", error);
  return refused(error.message, error.kind, error);
}
