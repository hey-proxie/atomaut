import type { Choice, Plugin } from "../../plugins-model.types.ts";

/** The props of the words of a plugin option. */
export type OptionWordsProps = Readonly<{ plugin: Plugin; pick: Choice | null }>;
