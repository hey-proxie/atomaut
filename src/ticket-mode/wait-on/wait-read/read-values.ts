// @ts-check
/** What every kind of wait reads an answer with: the unreadable reading and its reason, and the client's printed text as JSON. */
import type { Reading,Wait } from "../index.types.ts";
import type { Attempt,ReadOf } from "./read-values.types.ts";

export const firstLine = (text: unknown): string => String(text ?? "").split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

export const unreadable = (wait: Wait, why: string): Reading => ({ wait, status: "unreadable", why });
export const whyOf = (error: unknown): string => firstLine((error as Error)?.message ?? error) || "it gave no reason";

export const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

export async function attempt<T>(read: ReadOf<T>): Promise<Attempt<T>> {
  try {
    return { value: await read() };
  } catch (error) {
    return { error };
  }
}

const parseOrUndefined = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * What the client printed in `text`, as JSON: the whole of it, or else from the first line that starts with `{` (a `pnpm run` banner comes before the JSON unless it is given `--silent`). Undefined when neither parses.
 * @param text what the client printed
 */
export function parsedStatus(text: string): unknown {
  const start = text.search(/^\{/m);
  return parseOrUndefined(text) ?? (start < 0 ? undefined : parseOrUndefined(text.slice(start)));
}
