/**
 * The fixtures `overlap.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";

export const PULL = "https://github.com/a11ign/a11ign/pull/1";
export const NEVER_HOLD = ["middleware/results/**"];
export const inRepository = (...paths: string[]): string[] => paths.map((path) => `a11ign:${path}`);
export const results = (key: string): string => `middleware/results/dev-loop/${key}/`;
export const run = (key: string, over: Record<string, unknown> = {}): ViewEntry => ({ ticket: { key }, projectRepo: "a11ign", phase: "queued", queuedAt: 1, ...over }) as unknown as ViewEntry;
