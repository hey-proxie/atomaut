import type { readChairmanPriority } from "../../work-gate/causes/rows-offer.ts";

/** A row of the offer tests: its number, title, labels, body and the milestone it belongs to, when it has one. */
export type Row = { number: number; title: string; labels: { name: string }[]; body: string; milestone?: { number: number; title: string } };

/** A row known by its number alone. */
export type NumberedRow = { number: number };

/** The options a ready row is built with: the paths its Region names, the labels besides `ready`, and its milestone. */
export type ReadyOptions = { region?: string[]; labels?: string[]; milestone?: Row["milestone"] };

/** The labellers of each row by its number, one login per line, oldest first; it throws when the history cannot be read. */
export type Labellers = (number: number) => string;

/** The stderr writer the tests replace: it takes a chunk and reports whether it was written. */
export type StderrWrite = (chunk: string) => boolean;

/** The read the chairman-priority reader makes: the chairman rows and the labels it ignored. */
export type ChairmanReader = () => ReturnType<typeof readChairmanPriority>;

/** An order that asks for a fresh session: the flag it carries. */
export type FreshOrder = { startFresh?: boolean };

/** An order that carries a prompt. */
export type PromptOrder = { prompt: string };

/** The body run while the stderr writer is replaced: it answers with the value the test reads. */
export type StderrBody<T> = () => T;
