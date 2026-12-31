import type { Readable, Writable } from "node:stream";

import type { ListModel } from "./list-model.ts";
import type { PromptCancelledError } from "./prompts.ts";

/** One line of a list: what it answers, how it reads, and a hint shown beside it. */
export type Choice<V> = Readonly<{ value: V; label: string; hint?: string }>;

/** A list to pick from: those in `ticked` start ticked, `filter` lets the person type to narrow it, and `required` refuses an empty answer. */
export type PickQuestion<V extends string> = Readonly<{ message: string; choices: readonly Choice<V>[]; ticked: readonly V[]; filter: boolean; required: boolean }>;

/**
 * It is three calls so that `onboard-repos.ts` imports no library, and its tests stub it with a script.
 */
export interface Prompts {
  /**
   * Pick any number of the choices.
   * @param question the list to ask
   * @returns the ticked values, in the list's order
   */
  pickMany<V extends string>(question: PickQuestion<V>): Promise<V[]>;
  confirm(question: { message: string; initial: boolean }): Promise<boolean>;
  /**
   * A line that starts as `initial`: enter accepts it.
   * @param question the line to ask, with the text it starts as
   * @param question.message the question the line answers
   * @param question.initial the text the line starts as
   */
  text(question: { message: string; initial: string }): Promise<string>;
}

/** The input and output the prompts use, when they are not this process's terminal. */
export type Streams = Readonly<{ input?: Readable; output?: Writable }>;

/** A list being asked: what is asked and drawn where, and how its promise is settled. */
export type Asking<V extends string> = Readonly<{
  question: PickQuestion<V>;
  input: Readable;
  output: Writable;
  model: ListModel<V>;
  rows: number;
  resolve: (picked: V[]) => void;
  reject: (cancelled: PromptCancelledError) => void;
}>;

/** Draws one frame of a list over the lines it drew last. */
export type Show = (frame: readonly string[]) => void;

/** A list being asked, with the means to draw it and stop listening. */
export type Session<V extends string> = Asking<V> & Readonly<{ show: Show; stopListening: () => void }>;

/** A writable stream that may be a terminal, with its size in rows and columns. */
export type TtyWritable = Writable & { rows?: number; columns?: number };

/** A readable stream that may be a terminal. */
export type TtyReadable = Readable & { isTTY?: boolean };

/** A readable stream that may be a terminal, and can switch its raw mode. */
export type RawModeReadable = Readable & { setRawMode?: (isRaw: boolean) => void };

/** Settles a list's promise once it is finished. */
export type PickSettle = () => void;

/** A yes or no question, with the answer it starts as. */
export type ConfirmQuestion = { message: string; initial: boolean };

/** A list that the person may type to filter, or not. */
export type FilterableList = { filter: boolean };
