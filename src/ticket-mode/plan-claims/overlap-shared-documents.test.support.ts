/**
 * The fixtures `overlap-shared-documents.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";

export const REPO = "atomaut";
export const PULL = "https://github.com/hey-proxie/atomaut/pull/2596";
export const inRepository = (...paths: string[]): string[] => paths.map((path) => `${REPO}:${path}`);
export const run = (over: Record<string, unknown>) => ({ ticket: { key: "A" }, projectRepo: REPO, phase: "queued", ...over }) as unknown as ViewEntry;
export const NOTHING = { paths: [], repoWide: null };
