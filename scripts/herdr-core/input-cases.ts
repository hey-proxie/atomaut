/** Cases 4 to 6: what a read gives and sends, and what typing, keys and an interrupt put into a program. */
import { type Bench, goesOn, typed, verdict } from "./bench.ts";
import type { Delivery, Interrupt, Judged, Program, ReadAnswer, Reads, Typed, Verdict } from "./index.types.ts";
import { until } from "./until.ts";

const ESCAPE = "\u{1B}";
const ENTER = "\r";
const CONTROL_C = "\u{3}";
const PASTE_START = `${ESCAPE}[200~`;
const PASTE_END = `${ESCAPE}[201~`;
const KEYS = ["enter", "esc", "up", "down", "ctrl+c"];
const KEY_BYTES = [ENTER, ESCAPE, `${ESCAPE}[A`, `${ESCAPE}[B`, CONTROL_C].join("");
const LAST_LINE = 200;
const HISTORY = 40;

export async function reading(bench: Bench): Promise<Verdict> {
  const plain = await bench.run({ mode: "lines", parameters: { size: { cols: 80, rows: 24 } } });
  const got = await linesRead(bench, plain);
  const full = await bench.run({ mode: "fullscreen" });
  const onScreen = await typedByRead(bench, full, 0);
  const inHistory = await typedByRead(bench, full, HISTORY);
  return readingVerdict({ got, onScreen, inHistory, atPlain: typed(plain) });
}

/** Judge what the reads gave and typed, as `reads` has them. */
function readingVerdict(reads: Reads): Verdict {
  const { got, onScreen, inHistory, atPlain } = reads;
  const isQuiet = atPlain + onScreen.bytes + inHistory.bytes === "";
  const isWhole = got.at(-1) === LAST_LINE && got.length >= HISTORY;
  const seen =
    `${HISTORY} lines of ${LAST_LINE} gave lines ${got[0]} to ${got.at(-1)} (${got.length}, with the screen); a screen read of a full-screen ` +
    `program typed ${onScreen.bytes.length} bytes at it; a history read (how: ${inHistory.how}) typed ${inHistory.bytes.length}, ` +
    `starting ${JSON.stringify(inHistory.bytes.slice(0, 12))}`;
  return verdict(isQuiet && isWhole ? "ok" : "differs", seen);
}

/** The numbers of the lines a read with history on `bench` gives of `program`. */
async function linesRead(bench: Bench, program: Program): Promise<number[]> {
  const { text } = await read(bench, program, HISTORY);
  return Array.from(text.matchAll(/^line (\d+)/gm), (match) => Number(match[1]));
}

function read(bench: Bench, program: Program, lines: number): Promise<ReadAnswer> {
  return bench.connection.call<ReadAnswer>("terminal.read", { terminal: program.address, lines });
}

/** The bytes a read of `lines` of history on `bench` put into `program`, and how `hc` says it read. */
async function typedByRead(bench: Bench, program: Program, lines: number): Promise<Typed> {
  const before = typed(program).length;
  const { how } = await read(bench, program, lines);
  await goesOn(program);
  return { bytes: typed(program).slice(before), how };
}

export async function typing(bench: Bench): Promise<Verdict> {
  const program = await bench.run({ mode: "paste" });
  const one = await delivered(bench, program, "one line");
  const several = await delivered(bench, program, "first of three\n  second 'quoted'\nthird");
  return verdict(one.isExact && several.isExact ? "ok" : "stops us", `${one.seen}; ${several.seen}`);
}

/** One `terminal.send` of `text` on `bench`, judged by the bytes `program` got for it alone. */
async function delivered(bench: Bench, program: Program, text: string): Promise<Judged> {
  const { bytes, seconds } = await send(bench, program, text);
  const isExact = bytes.replaceAll("\r", "\n") === `${PASTE_START}${text}${PASTE_END}\n`;
  const shape = isExact ? "one bracketed paste and one Enter" : JSON.stringify(bytes);
  const newlines = bytes.includes("\n") ? ", newlines kept" : "";
  return { isExact, seen: `${text.split("\n").length} line(s): ${shape}${newlines}, ${seconds.toFixed(1)} s` };
}

async function send(bench: Bench, program: Program, text: string): Promise<Delivery> {
  const before = typed(program).length;
  const began = Date.now();
  await bench.connection.call("terminal.send", { terminal: program.address, text });
  await until("the Enter after the paste", () => typed(program).slice(before).endsWith(`${PASTE_END}${ENTER}`));
  const seconds = (Date.now() - began) / 1000;
  await goesOn(program);
  return { bytes: typed(program).slice(before), seconds };
}

export async function keys(bench: Bench): Promise<Verdict> {
  const program = await bench.run();
  await bench.connection.call("terminal.keys", { terminal: program.address, keys: KEYS });
  await until("the keys", () => typed(program).length >= KEY_BYTES.length);
  const pressed = typed(program);
  const { key, outcome } = await bench.connection.call<Interrupt>("terminal.interrupt", { terminal: program.address, timeout: 1 });
  await until("the interrupt", () => typed(program).length > pressed.length);
  const sent = typed(program).slice(pressed.length);
  const seen = `${KEYS.join(", ")} arrived as ${JSON.stringify(pressed)}; terminal.interrupt sent ${key} (${JSON.stringify(sent)}), outcome ${outcome}`;
  return verdict(pressed === KEY_BYTES && sent === CONTROL_C ? "ok" : "differs", seen);
}
