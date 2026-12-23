// @ts-check
/** A write the board accepted and has not finished (HEY-272), and what is said beside a tool's answer. */
import { AsyncLocalStorage } from "node:async_hooks";

/** A write the board accepted and has not finished: the board's own sentence, which is no failure. */
export class BoardPending extends Error {}

const notes = new AsyncLocalStorage<string[]>();

/** Add `note` after what the tool now running answers. */
export const footnote = (note: string): void => void notes.getStore()?.push(note);

/** What `run` answers, and the notes made while it ran. */
export async function noted<T>(run: () => Promise<T>): Promise<Readonly<{ answer: T; note: string }>> {
  const made: string[] = [];
  const answer = await notes.run(made, run);
  return { answer, note: made.map((each) => ` ${each}`).join("") };
}
