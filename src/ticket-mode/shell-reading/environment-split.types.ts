/** The shapes of `environment-split.ts`. */
import type { Given } from "./shell-handoffs.types.ts";

/** What `env`'s split option hands on, one script for each reading of its value, and where it stands: every word from there on is in the script, which is read in turn, so nothing there is read with the command. */
export type EnvironmentSplit = { at: number; given: Given[] };

/** What `env -S`'s value is taken to mean: which of its tokens the outer shell reads, and what a substitution's opener between double quotes comes to. */
export type ValueReading = Readonly<{ isShellsToRead: (token: EnvironmentValueToken) => boolean; inQuotes: (opener: string) => string }>;

/** The name of the nearest wrapper before a place in a command's words, empty when there is none. */
export type WrapperName = (at: number) => string;

/** The group of `ENV_VALUE_TOKEN` that matched one token of `env -S`'s value. The one that ends the value is cut before any is read. */
export type EnvironmentValueToken = Readonly<Partial<Record<"comment" | "separator" | "escaped" | "single" | "double" | "lineBreak" | "substitution" | "stray" | "operator", string>>>;
