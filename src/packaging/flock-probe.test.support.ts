/**
 * Whether a lock can be taken now, asked through ONE shell for a whole test file: a case that waits for a slot to be free asks again and again, and each `flock` of its own would count as a program.
 */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";

/** One line in is a lock file, one line out says whether `flock` could take it. */
const ASK = 'while IFS= read -r lock; do flock --nonblock "$lock" true && echo free || echo held; done';

/** Asks the one shell about lock files, one at a time; `end` kills it. */
export function flockProbe(): { isFree: (lockFile: string) => Promise<boolean>; end: () => void } {
  const shell = spawn("sh", ["-c", ASK], { stdio: ["pipe", "pipe", "inherit"] });
  return { isFree: inTurn((lockFile) => ask(shell, lockFile)), end: () => void shell.kill("SIGKILL") };
}

/** The answer of `shell` about `lockFile`. */
function ask(shell: ChildProcessByStdio<Writable, Readable, null>, lockFile: string): Promise<boolean> {
  return new Promise((done) => {
    shell.stdout.once("data", (answer) => done(String(answer).trim() === "free"));
    shell.stdin.write(`${lockFile}\n`);
  });
}

/** `question`, asked of one lock file only when the one before has been answered. */
function inTurn(question: (lockFile: string) => Promise<boolean>): (lockFile: string) => Promise<boolean> {
  let last: Promise<unknown> = Promise.resolve();
  return (lockFile) => {
    const answered = last.then(() => question(lockFile));
    last = answered;
    return answered;
  };
}
