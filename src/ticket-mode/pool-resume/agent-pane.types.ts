import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PromptOptions } from "../pool/pool-herdr.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";

/** A prompt: its text, and whether its sender sends it again. */
export type Prompting = PromptOptions & { text: string };

/** How a sender prompts a run's agent, and how it words the level of its line for a refusal. */
export type Sender = {
  send: (context: PoolContext, place: Pick<RunPlace, "name" | "pane">, text: string) => Promise<string | null>;
  levelled: (sentence: string, refusal: string) => string;
};
