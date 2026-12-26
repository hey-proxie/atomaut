// @ts-check
/**
 * module: the voice front -- a quick spoken answer to what was said, from a small model kept warm, while the liaison works on the full one
 *
 * A spoken turn through the liaison is a Claude Code turn: the message is typed into its pane, it reads the board, and its reply is sent by another process. The person hears
 * nothing for all of that. With `ack: "front"` the listener asks the front first: one `claude` process, started once and kept running, on a small model with no tools, that
 * answers in about half a second. It speaks one sentence, and says whether the liaison is needed at all, so "thanks, that's all" is answered once and not twice.
 *
 * THE FRONT KNOWS NOTHING OF THE BOARD. It has no tools and is told never to state a fact about the board, a ticket or code: it acknowledges, says what will happen, and
 * keeps the conversation going. Each reply the liaison gives is told to it, so a follow-up is understood. A front that is slow, gone or unreadable never holds a message back:
 * its answer is then the plain acknowledgement, and the message goes to the liaison.
 */
import { mkdirSync } from "node:fs";

import type { ContentBlock, FrontAnswer, FrontPorts, Pending, StreamEvent } from "./front.types.ts";
import type { Child } from "./seams.types.ts";

/** The model the front runs on: the quickest, since it says one sentence and looks nothing up. */
export const FRONT_MODEL = "haiku";

/** How long an answer is waited for before the plain acknowledgement is said instead and the message goes on, in ms. */
export const FRONT_ANSWER_MS = 3000;

/** After this many turns the process is started again, so its context, and with it each answer's wait, stays small. */
export const FRONT_TURNS_PER_PROCESS = 40;

/** What the front starts its answer with when the liaison is needed, and when it is not. */
export const PASS = "PASS:";
export const SELF = "SELF:";

/** What the front is told it is. */
export const FRONT_BRIEF = [
  "You are the spoken voice of a work assistant, talking with one person in the room. You answer first; the looking up and the doing happen behind you, and the result is said to them after you.",
  "You have no tools and you know no facts about the board, tickets, pull requests or code. Never state or guess one. You will be told what was said to the person after a look-up; you may refer to that.",
  `Answer every message with ${PASS} or ${SELF}, then one short, natural spoken sentence, under 20 words, with no markdown.`,
  `${PASS} when something must be looked up or done: any question about the work or the board, any request to do something, anything you are unsure of. Your sentence acknowledges it and says what you will do, in the first person, for example "Let me check what's running."`,
  `${SELF} only for small talk that needs no fact and no action, such as thanks, goodbye or "can you hear me". Your sentence is the whole answer.`,
  "Speak as one assistant: say \"I\" and \"let me\", and never mention anyone else doing the work.",
].join("\n");

/** Settles `promise` for the chain of answers: its result is dropped, and a failure too. */
async function settledOf(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch {
    return;
  }
}

/** One `claude` process in stream-json mode, asked one message at a time. */
export class Front {
  readonly #ports: FrontPorts;
  #child: Child | null = null;
  #turns = 0;
  #buffer = "";
  #pending: Pending | null = null;
  #text = "";
  #heard: string[] = [];
  #chain: Promise<unknown> = Promise.resolve();

  constructor(ports: FrontPorts) {
    this.#ports = ports;
  }

  /** Starts the process now, so the first message does not wait for it. Nothing happens without `claude`. */
  warm(): void {
    this.#started();
  }

  /**
   * The front's answer to `said`: what to say, and whether the liaison is needed. It never rejects. With no front, a slow one or an answer it cannot read, it is
   * `{ say: "", pass: true }`: nothing said here, and the message goes on as it would without a front.
   */
  answer(said: string): Promise<FrontAnswer> {
    const next = this.#answerAfter(said);
    this.#chain = settledOf(next);
    return next;
  }

  /** The front's answer to `said`, once the answer before it is settled. */
  async #answerAfter(said: string): Promise<FrontAnswer> {
    await this.#chain;
    return this.#ask(said);
  }

  /**
   * Tells the front what the liaison said to the person, so the next message is understood in its light.
   * @param reply the liaison's words, as they are said
   */
  told(reply: string): void {
    if (reply.trim() !== "") this.#heard.push(reply.trim());
  }

  async #ask(said: string): Promise<FrontAnswer> {
    const child = this.#started();
    if (child === null) return PLAIN;
    const text = await Promise.race([this.#reply(child, this.#messageFor(said)), this.#noAnswerAfterWait()]);
    if (text === null) return this.#gaveUp("did not answer in time");
    return answerOf(text) ?? this.#gaveUp(`answered in a form it was not asked for: ${JSON.stringify(text.slice(0, 80))}`);
  }

  /** Waits the time an answer is given, then answers that there was none. */
  async #noAnswerAfterWait(): Promise<null> {
    await this.#ports.wait(FRONT_ANSWER_MS);
    return null;
  }

  /** The message `said` as the front is given it: what the liaison said since the last one, then the person's words. */
  #messageFor(said: string): string {
    const heard = this.#heard.splice(0).map((reply) => `(After looking it up, you told them: ${reply})`);
    return [...heard, `They said: ${said}`].join("\n");
  }

  #reply(child: Child, message: string): Promise<string | null> {
    return new Promise((resolve) => {
      this.#pending = resolve;
      this.#text = "";
      this.#turns += 1;
      child.stdin?.write(`${JSON.stringify({ type: "user", message: { role: "user", content: message } })}\n`);
    });
  }

  /**
   * A front that failed: the process is started afresh for the next message, and this one goes on as it would without a front.
   * @param why what went wrong, for the log
   */
  #gaveUp(why: string): FrontAnswer {
    this.#ports.log(`voice: the front ${why}; the message goes to the liaison`);
    this.close();
    return PLAIN;
  }

  /** Ends the process. */
  close(): void {
    this.#child?.kill();
    this.#child = null;
  }

  /** The running process, started if there is none or it has had its turns; null without `claude` or when it cannot be started. */
  #started(): Child | null {
    if (this.#turns >= FRONT_TURNS_PER_PROCESS) this.close();
    this.#child ??= this.#spawned();
    return this.#child;
  }

  /** A new process, watched, with its turns counted from nought; null when it cannot be started. */
  #spawned(): Child | null {
    const child = spawnFront(this.#ports);
    if (child !== null) {
      this.#turns = 0;
      this.#watch(child);
    }
    return child;
  }

  #watch(child: Child): void {
    child.stdout?.on("data", (chunk: Buffer) => this.#read(String(chunk)));
    child.once("exit", () => {
      if (this.#child === child) this.#child = null;
      this.#settle(null);
    });
  }

  #read(chunk: string): void {
    this.#buffer += chunk;
    for (let end = this.#buffer.indexOf("\n"); end >= 0; end = this.#buffer.indexOf("\n")) this.#event(this.#takeLine(end));
  }

  /**
   * The buffered line that ends at `end`, taken out of the buffer.
   * @param end where its newline is
   */
  #takeLine(end: number): string {
    const line = this.#buffer.slice(0, end);
    this.#buffer = this.#buffer.slice(end + 1);
    return line;
  }

  #event(line: string): void {
    const event = parsed(line);
    if (event?.type === "assistant") this.#text += textOf(event);
    if (event?.type === "result") this.#settle(this.#text);
  }

  #settle(text: string | null): void {
    const pending = this.#pending;
    this.#pending = null;
    pending?.(text);
  }
}

/** The front's `claude` of `ports`, started in its folder; null without `claude`. */
function spawnFront(ports: FrontPorts): Child | null {
  const { claude } = ports;
  return claude === null ? null : spawnIn(claude, ports);
}

/** `claude` started as the front in the folder of `ports`; null, logged, when it cannot be. */
function spawnIn(claude: string, ports: FrontPorts): Child | null {
  try {
    mkdirSync(ports.folder, { recursive: true });
    return ports.processes.spawn(claude, frontArguments(), { cwd: ports.folder, stdio: ["pipe", "pipe", "ignore"] });
  } catch (error) {
    ports.log(`voice: the front could not start: ${String(error)}`);
    return null;
  }
}

/** What is said and done when the front gives nothing: nothing said here, and the message goes on. */
const PLAIN: FrontAnswer = Object.freeze({ say: "", pass: true });

/** The arguments of the front's `claude`: streaming in and out, the small model, no tools, no MCP server, no settings, no session kept on disk. */
export function frontArguments(): readonly string[] {
  return [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--model", FRONT_MODEL, "--effort", "low",
    "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--no-session-persistence", "--system-prompt", FRONT_BRIEF,
  ];
}

/** The answer in `text`, which starts with {@link PASS} or {@link SELF}; null when it starts with neither or says nothing after it. */
export function answerOf(text: string): FrontAnswer | null {
  const trimmed = text.trim();
  const mark = [PASS, SELF].find((prefix) => trimmed.toUpperCase().startsWith(prefix));
  const say = mark === undefined ? "" : trimmed.slice(mark.length).trim();
  return say === "" ? null : { say, pass: mark === PASS };
}

/** `line` as a stream-json event, or null when it is not one. */
function parsed(line: string): StreamEvent | null {
  try {
    return JSON.parse(line) as StreamEvent;
  } catch {
    return null;
  }
}

/** The text blocks of an `assistant` event of stream-json, `message`, joined. */
function textOf({ message }: StreamEvent): string {
  const content = message?.content;
  if (!Array.isArray(content)) return "";
  return content.map((block: ContentBlock) => (block.type === "text" ? block.text ?? "" : "")).join("");
}
