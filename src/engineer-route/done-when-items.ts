/**
 * Reading a route's row from its body: the Region's files, the Acceptance command, the Done-when items, the test-file check, and what the provider is shown of the row. Pure over the body.
 */
import { extractLabeledSection } from "../region-paths/labeled-section.ts";

/**
 * The Done-when's items: the numbered or bulleted lines under that heading.
 * @param body the row's body text
 */
export function doneWhenItems(body: string): string[] {
  return (extractLabeledSection(body, "Done-when") ?? "").split("\n")
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-*])\s+/, "").trim())
    .filter((line) => line !== "");
}