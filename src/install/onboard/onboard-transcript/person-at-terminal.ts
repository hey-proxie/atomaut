/** The person at the terminal: the real prompts drawn on a screen, each question waited for and answered with the keys a terminal sends. */
import { PassThrough, Writable } from "node:stream";

import type { clackPrompts as ClackPrompts } from "../../prompts/prompts.ts";
import { Screen } from "../../prompts/screen-fixture.ts";
import type { Flow, Terminal } from "../onboard-transcript.types.ts";
import type { AskedQuestion, KeepWaiting } from "./person-at-terminal.types.ts";

/** The longest a prompt may take to be drawn before the flow is called stuck: the limit A11-222's test has. */
const DRAW_LIMIT_MS = 5000;

const KEY_GAP_MS = 20;

const POLL_MS = 10;

const SCREEN_COLUMNS = 100;

const SCREEN_ROWS = 40;

const ESCAPE = "\u{1B}";

const DELETE = "\u{7F}";

const [DOWN, ENTER, SPACE, BACKSPACE] = [`${ESCAPE}[B`, "\r", " ", DELETE];

/** The answers a person gives, as the keys a terminal sends, once the question is drawn: pick the second checkout off, add repositories from the organisation, filter to `plug` and `tool` and tick one of each, confirm the clone, and take the default No to cloning the rest of the organisation and to the guidance interview. */
const ANSWERS: readonly (readonly [string, readonly string[]])[] = [
  ["Found 2 repositories in ~/repos", [DOWN, SPACE, ENTER]],
  ["Add repositories not cloned here?", ["y"]],
  ["Organisations to add repositories from", [ENTER]],
  ["Repositories to add (type to filter)", ["p", "l", "u", "g", SPACE, ...Array.from({ length: 4 }, () => BACKSPACE), "t", "o", "o", "l", SPACE, ENTER]],
  ["Clone into", [ENTER]],
  ["Clone 2 repositories into ~/repos?", [ENTER]],
  ["Let the board clone every other repository of a11ign", [ENTER]],
  ["Answer a short interview about", [ENTER]],
];

/** A terminal with nothing drawn: the keys go in at its `input`, and what is drawn at its `output` is kept on its `screen`. The prompts are the real ones, made by `clackPrompts`. */
export function newTerminal(clackPrompts: typeof ClackPrompts): Terminal {
  const screen = new Screen();
  const input = new PassThrough();
  const output = Object.assign(new Writable({ write(chunk, _encoding, done) { screen.feed(String(chunk)); done(); } }), { columns: SCREEN_COLUMNS, rows: SCREEN_ROWS });
  return { input, output, screen, prompts: clackPrompts({ input, output }) };
}

/** Answers every question of the `flow` at `terminal`, and says what the screen shows when it ends. THROWS `TranscriptFailure` with the screen so far. */
export async function converse(terminal: Terminal, flow: Flow): Promise<string> {
  try {
    await answerAll(terminal, flow);
    return `${transcriptOn(terminal.screen)}\n`;
  } catch (error) {
    throw Object.assign(new Error(Error.isError(error) ? error.message : String(error)), { screen: transcriptOn(terminal.screen) });
  }
}

/** Everything `screen` shows, without the blank rows below the last line. */
const transcriptOn = (screen: Screen): string => screen.lines().join("\n").trimEnd();

/** Answers each question once it is drawn at `terminal`, then waits for the `flow` to end, within the same limit: a question nobody here answers ends the command, it does not hang it. THROWS what the flow threw. */
async function answerAll(terminal: Terminal, flow: Flow): Promise<void> {
  for (const [question, keys] of ANSWERS) await answer({ question, keys }, terminal, flow);
  for (let waited = 0; !flow.ended(); waited += POLL_MS) await keepWaiting({ waited, expected: "the end of the flow" }, flow);
  if (flow.failure() !== undefined) throw flow.failure();
}

/** Waits until the `ask`ed question is on the screen of `terminal`, and sends the keys that answer it. THROWS when the `flow` fails meanwhile, or the question is not drawn within the limit. */
async function answer(ask: AskedQuestion, terminal: Terminal, flow: Flow): Promise<void> {
  for (let waited = 0; !transcriptOn(terminal.screen).includes(ask.question); waited += POLL_MS) await keepWaiting({ waited, expected: ask.question }, flow);
  for (const key of ask.keys) await typeKey(key, terminal.input);
}

/** Waits one poll for what the `wait` expects, or THROWS when the `flow` failed or the time already waited is past the limit. */
async function keepWaiting(wait: KeepWaiting, flow: Flow): Promise<void> {
  if (flow.failure() !== undefined) throw flow.failure();
  if (wait.waited > DRAW_LIMIT_MS) throw new Error(`never reached: ${wait.expected}`);
  await pause(POLL_MS);
}

/** Types `key` at `input`, a moment after the one before. */
async function typeKey(key: string, input: PassThrough): Promise<void> {
  await pause(KEY_GAP_MS);
  input.write(key);
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
