/** HEY-678: made-up ticket transcripts for the skills' figures of a week */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { MadeTurn } from "./week.types.ts";

const line = (record: object): string => `${JSON.stringify(record)}\n`;

/** The turn `id` that read `input` tokens and calls each of `skills`, answered by `model`. */
export const turn = (id: string, input: number, { skills = [], model = "claude-opus-5-6" }: MadeTurn = {}): string => line({
  type: "assistant", timestamp: "2027-01-01T00:00:00.000Z",
  message: { id, model, usage: { input_tokens: input, output_tokens: 0 }, content: skills.map((skill) => ({ type: "tool_use", id: `${id}-${skill}`, name: "Skill", input: { skill: `atomaut:${skill}` } })) },
});

/** The transcript of the session `name` of `ticket` under the projects folder `root`. */
export const transcriptOf = (root: string, ticket: string, name = "s1"): string => join(root, `-h-tickets-worktrees-${ticket}`, `${name}.jsonl`);

/** Writes `text` to `file`, last changed at `modified` ms. */
export function writeAt(file: string, text: string, modified: number): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, modified / 1000, modified / 1000);
}
