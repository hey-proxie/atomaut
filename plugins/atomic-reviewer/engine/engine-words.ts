/**
 * What the reviewer's prompt and verdict say of the engine it runs on (HEY-397).
 */
import { ENGINE_NAMES } from "./engine-choice.ts";
import type { Engine } from "./index.types.ts";

const ENGINE_LINE_START = "Reviewed by: ";

/**
 * The line a verdict ends with.
 * @param engine the engine that wrote it
 * @param model the model it ran
 */
export const engineLine = (engine: Engine, model: string): string => `${ENGINE_LINE_START}${ENGINE_NAMES[engine]} (${model})`;

/** What a Claude reviewer is told that Codex needs no telling: it loads no instructions file and no skill. */
const CLAUDE_WORDS = "Read the `AGENTS.md` at the top of your checkout first, if it has one: you are not given it by yourself. "
  + "You have no skills here, so where an instruction names the `row-review` skill, review as your role file says without it. "
  + "Output too long to show you is saved where you cannot read it, so write long output to a file under `$TMPDIR` and read that in parts.";

/**
 * What is added to the prompt of a reviewer of `engine` running `model`.
 * @param engine the reviewer's engine
 * @param model the reviewer's model
 */
export function engineWords(engine: Engine, model: string): string {
  const line = `End your verdict file with this line, on a line of its own, so the pull request says which engine wrote the review: \`${engineLine(engine, model)}\`.`;
  return engine === "claude" ? `${CLAUDE_WORDS}\n\n${line}` : line;
}

/**
 * The verdict `text` with the engine line at its end, or null when it has one already.
 * @param text the verdict file's text
 * @param line the engine line
 */
export const withEngineLine = (text: string, line: string): string | null => (text.split("\n").some((each) => each.startsWith(ENGINE_LINE_START)) ? null : `${text.trimEnd()}\n\n${line}\n`);
