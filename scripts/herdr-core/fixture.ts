/**
 * The program `check.ts` runs inside a terminal, in place of an agent: `node fixture.ts <folder> <mode> [argument...]`.
 *
 * It says what it was started with, notes each start, logs every byte typed at it and counts while it lives, all in `<folder>`. The
 * `ready` file is written last: the check goes on only once everything else is in place.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Setup } from "./index.types.ts";

const [folder = "", mode = "", ...programArguments] = process.argv.slice(2);
const LINES = 200;
const TICK = 100;
const EXIT_AFTER = 500;
const ESCAPE = "\u{1B}";
const CSI = `${ESCAPE}[`;
/** Bracketed paste, asked for. */
const PASTE_MODE = `${CSI}?2004h`;
/** The alternate screen with mouse reporting, as a full-screen agent asks for them. */
const FULL_SCREEN = `${CSI}?1049h${CSI}?1000h${CSI}?1006h${CSI}Hfull screen\r\n`;

const SETUP: Record<string, Setup> = {
  paste: () => PASTE_MODE,
  lines: () => Array.from({ length: LINES }, (_unused, index) => `line ${index + 1}\r\n`).join(""),
  fullscreen: () => FULL_SCREEN,
};

const at = (name: string): string => path.join(folder, name);

main();

function main(): void {
  report();
  listen();
  process.stdout.write(`${SETUP[mode]?.() ?? ""}fixture ready\r\n`);
  const counting = count();
  if (mode === "exit") setTimeout(() => exit(counting), EXIT_AFTER);
  writeFileSync(at("ready"), "");
}

function report(): void {
  appendFileSync(at("starts"), `${process.pid}\n`);
  const { columns, rows } = process.stdout;
  const started = { argv: programArguments, cwd: process.cwd(), marker: process.env.HC_CHECK_MARKER, columns, rows };
  writeFileSync(at("report.json"), JSON.stringify(started));
}

function listen(): void {
  writeFileSync(at("input"), "");
  process.stdin.setRawMode(true);
  process.stdin.on("data", (bytes) => appendFileSync(at("input"), bytes));
}

/** Count in the `ticks` file; the timer is given so that the program can end by itself. */
function count(): NodeJS.Timeout {
  let ticks = 0;
  return setInterval(() => writeFileSync(at("ticks"), String(++ticks)), TICK);
}

/** End with the code the check asked for, once nothing of `counting` or the keyboard holds the program. */
function exit(counting: NodeJS.Timeout): void {
  process.exitCode = Number(programArguments[0]);
  clearInterval(counting);
  process.stdin.destroy();
}
