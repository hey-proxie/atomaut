import { createInterface, emitKeypressEvents, type Interface, type Key } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { confirm, isCancel, text } from "@clack/prompts";
import { ListModel, marks, type KeyAction } from "./list-model.ts";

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

/** The person stopped a prompt (Ctrl-C or Esc). */
export class PromptCancelled extends Error {
  constructor() {
    super("the prompt was cancelled");
  }
}

/** The most choices drawn at once; a longer list scrolls with the highlight. */
const WINDOW = 10;

type Streams = Readonly<{ input?: Readable; output?: Writable }>;

/**
 * The prompts: lists of atomaut's own, and clack's yes or no and prefilled line, on this process's terminal unless `streams` name others (a test drives them with key bytes).
 * A yes or no and a prefilled line come from `@clack/prompts` with `withGuide: false`, so their output is plain lines with no bar down the left.
 * @param streams the input and output to use, when not this process's terminal
 */
export function clackPrompts(streams: Streams = {}): Prompts {
  const common = { ...streams, withGuide: false };
  return {
    pickMany: (question) => pickMany(question, streams),
    async confirm({ message, initial }) {
      return answered<boolean>(await confirm({ ...common, message, initialValue: initial }));
    },
    async text({ message, initial }) {
      return answered<string>(await text({ ...common, message, initialValue: initial, defaultValue: initial }));
    },
  };
}

/**
 * The answer of a prompt, or {@link PromptCancelled} when it was cancelled.
 * @param value what the prompt returned
 */
function answered<T>(value: unknown): T {
  if (isCancel(value)) throw new PromptCancelled();
  return value as T;
}

/**
 * One list, asked on `streams` (this process's terminal unless a test names others).
 * The list is atomaut's own, because clack's list cannot be made to read as a picker: it ticks with Space only after an arrow key has moved, and it hard-codes its hint lines. It reads Node's own readline keypresses, which behave the same in macOS Terminal, iTerm and Linux terminals, and draws ASCII marks where the terminal has no Unicode.
 * @param question the list to ask
 * @param streams the input and output the list is drawn on and read from
 */
function pickMany<V extends string>(question: PickQuestion<V>, streams: Streams): Promise<V[]> {
  const input = streams.input ?? process.stdin;
  const output = streams.output ?? process.stdout;
  const model = new ListModel(question);
  const rows = Math.max(3, Math.min(WINDOW, ((output as Writable & { rows?: number }).rows ?? 24) - 6));
  return new Promise<V[]>((resolve, reject) => listenForPick({ question, input, output, model, rows, resolve, reject }));
}

/** A list being asked: what is asked and drawn where, and how its promise is settled. */
type Asking<V extends string> = Readonly<{
  question: PickQuestion<V>;
  input: Readable;
  output: Writable;
  model: ListModel<V>;
  rows: number;
  resolve: (picked: V[]) => void;
  reject: (cancelled: PromptCancelled) => void;
}>;

type Show = (frame: readonly string[]) => void;

type Session<V extends string> = Asking<V> & Readonly<{ show: Show; stopListening: () => void }>;

function listenForPick<V extends string>(pick: Asking<V>): void {
  const { input, model, rows } = pick;
  const lines = keypressLinesOf(input);
  const onKey = (str: string | undefined, key: Key | undefined): void => onPickKey(session, str, key);
  const stopListening = (): void => {
    input.off("keypress", onKey);
    lines.close();
  };
  const session: Session<V> = { ...pick, show: screenOn(pick.output), stopListening };
  input.on("keypress", onKey);
  session.show(model.frame(rows));
}

function keypressLinesOf(input: Readable): Interface {
  const lines = createInterface({ input, tabSize: 1, prompt: "", escapeCodeTimeout: 50, terminal: true });
  emitKeypressEvents(input, lines);
  if ((input as Readable & { isTTY?: boolean }).isTTY) (input as Readable & { setRawMode?: (mode: boolean) => void }).setRawMode?.(true);
  return lines;
}

/**
 * Draws each frame over the one before it.
 * @param output the stream the frames are written to
 */
function screenOn(output: Writable): Show {
  let drawn = 0;
  return (frame) => {
    redraw(output, frame, drawn);
    drawn = frame.length;
  };
}

function onPickKey<V extends string>(session: Session<V>, str: string | undefined, key: Key | undefined): void {
  const { question, model, rows } = session;
  const action = actionOf(str, key);
  if (action === "cancel") return finishPick(session, () => session.reject(new PromptCancelled()), `${question.message}  cancelled`);
  if (action === "submit") return answerOrRedraw(session);
  if (action !== null) model.press(action);
  session.show(model.frame(rows));
}

function answerOrRedraw<V extends string>(session: Session<V>): void {
  const { model, rows, resolve } = session;
  const picked = model.submit();
  if (picked !== null) return finishPick(session, () => resolve(picked), model.summary(picked));
  session.show(model.frame(rows));
}

function finishPick<V extends string>({ stopListening, show }: Session<V>, settle: () => void, last: string): void {
  stopListening();
  show([last]);
  settle();
}

function actionOf(str: string | undefined, key: Key | undefined): KeyAction {
  if (key?.ctrl && key.name === "c") return "cancel";
  return navKeyOf(key?.name) ?? typedOf(str, key);
}

/**
 * Space ticks and unticks the highlighted item always, even in a filter, since a filter never takes a space: a repository's name has none.
 * @param name the key's name, as readline gives it
 */
function navKeyOf(name: string | undefined): KeyAction | undefined {
  switch (name) {
    case "escape": return "cancel";
    case "return": case "enter": return "submit";
    case "up": return "up";
    case "down": return "down";
    case "space": case "tab": return "toggle";
    case "backspace": return "erase";
    default: return undefined;
  }
}

function typedOf(str: string | undefined, key: Key | undefined): KeyAction {
  const printable = str !== undefined && str.length === 1 && str >= " " && str !== "\x7f" && !key?.ctrl && !key?.meta;
  return printable ? { typed: str } : null;
}

/**
 * Draws `lines` over the `drawn` lines before them.
 * @param output the stream the lines are written to
 * @param lines the lines to draw
 * @param drawn how many lines were drawn last time, to draw over
 */
function redraw(output: Writable, lines: readonly string[], drawn: number): void {
  const columns = (output as Writable & { columns?: number }).columns ?? 80;
  const fit = (line: string): string => (line.length >= columns ? `${line.slice(0, Math.max(1, columns - 2))}${marks.more}` : line);
  output.write(`${drawn > 0 ? `\x1b[${drawn}A` : ""}\r\x1b[J${lines.map((line) => `${fit(line)}\n`).join("")}`);
}
