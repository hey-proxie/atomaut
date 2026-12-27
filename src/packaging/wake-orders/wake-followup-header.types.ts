import type { clearThenPrompt as settlingClearThenPrompt } from "../../sessions/prompt-session-program.ts";

/** The arguments of one `clearThenPrompt` call that the header tests make. */
export type ClearThenPromptCall = {
  run: Parameters<typeof settlingClearThenPrompt>[0]; label: Parameters<typeof settlingClearThenPrompt>[1]["label"];
  text: Parameters<typeof settlingClearThenPrompt>[1]["text"]; options: Parameters<typeof settlingClearThenPrompt>[2];
};
