import type { GuidanceSource, HeldTexts } from "./guidance.types.ts";

/**
 * A repository's guidance held in memory, so a unit test starts no `git`.
 * @param files each file's text, by its path from the root
 * @param tree the other paths the commit holds
 */
export function memorySource(files: HeldTexts, tree: readonly string[] = []): GuidanceSource {
  return {
    ref: "origin/main",
    files: Object.entries(files).map(([path, text]) => ({ path, bytes: text.length })),
    read: async (path) => files[path],
    exists: async (path) => tree.includes(path) || Object.hasOwn(files, path),
  };
}

export const QUESTION = "Should a long list page or scroll?";

export const lists = (fields: Readonly<Record<string, string>> = {}): HeldTexts => ({ ".atomaut/decisions/lists.md": decisionText(fields) });

/**
 * A decision file on the question a test asks, its front matter changed by `fields`. `verdict` is what it decides.
 */
export function decisionText(fields: Readonly<Record<string, string>> = {}, verdict = "Page it."): string {
  const all = { id: "D-lists", title: "Lists", status: "accepted", question: QUESTION, source: "https://linear.app/x/NBF-0", "decided-by": "owner", date: "2026-10-01", "review-by": "2027-06-30", ...fields };
  const front = Object.entries(all).map(([key, value]) => `${key}: ${value}\n`).join("");
  return `---\n${front}---\n## Decision\n\n${verdict}\n`;
}
