/** The real results of three a11ign tickets, as the board would read their merged pull requests. */
import { readFileSync } from "node:fs";

import type { FindingsSection, MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";

export const REPLAYED = ["a11-1224", "a11-1200", "a11-1185"] as const;

const fixture = (name: string): string => readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");

/** What the merged pull request of `ticket` found: its body and the sections it added. */
export const foundBy = (ticket: string): MergedFindings => ({ title: ticket, number: 1, body: fixture(`${ticket}.body.md`), sections: sectionsOfWriteUp(ticket) });

/** The write-up of `ticket` split at its headings, as the code host reads the sections a diff adds. */
function sectionsOfWriteUp(ticket: string): FindingsSection[] {
  return fixture(`${ticket}.causes.md`).split(/^(?=#{1,6} )/m).filter((part) => part.startsWith("#")).map((part) => {
    const [heading, ...text] = part.split("\n");
    return { file: "causes.md", heading, text: text.join("\n").trim() };
  });
}
