
// @ts-check
/**
 * module: a fake `claude` for the voice front's tests: it answers each stream-json message it is written, in turn, and records what it was written and how it was started
 */
import type { Started, UserEvent } from "./fake-claude.types.ts";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { Child, Processes } from "../seams.types.ts";

/** A `claude` that answers each message it is written with the next of its answers, as stream-json; a `null` answer is never given. */
class FakeClaude {
  readonly written: string[] = [];
  readonly started: Started[] = [];
  readonly #answers: (string | null)[];
  #killed = 0;

  constructor(answers: (string | null)[]) {
    this.#answers = answers;
  }

  /** How many of its processes were ended. */
  killed(): number {
    return this.#killed;
  }

  /** What the front is given to start its program with. */
  get processes(): Processes {
    return { spawn: (file, commandArguments) => this.#spawn(file, commandArguments), isAlive: () => true, signal: () => {} };
  }

  #spawn(file: string, commandArguments: readonly string[]): Child {
    this.started.push({ file, args: commandArguments });
    const [stdin, stdout, events] = [new PassThrough(), new PassThrough(), new EventEmitter()];
    stdin.on("data", (chunk: Buffer) => this.#answer(String(chunk), stdout));
    const kill = () => {
      this.#killed += 1;
      return events.emit("exit", null);
    };
    return { pid: 4242, stdin, stdout, stderr: null, kill, once: events.once.bind(events) } as unknown as Child;
  }

  /** Records the message in `chunk`, and writes the next answer to `stdout`, unless it is one never given. */
  #answer(chunk: string, stdout: PassThrough): void {
    this.written.push((JSON.parse(chunk) as UserEvent).message.content);
    const answer = this.#answers.shift();
    if (answer === null || answer === undefined) return;
    stdout.write(`${JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: answer }] } })}\n${JSON.stringify({ type: "result" })}\n`);
  }
}

/** A fake `claude` answering with `answers`, in turn. */
export function fakeClaude(answers: (string | null)[]): FakeClaude {
  return new FakeClaude(answers);
}
