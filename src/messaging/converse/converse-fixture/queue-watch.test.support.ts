/** The queue, watched: what it printed on its own stderr is kept. */

import type { QueuePort } from "../../converse.types.ts";
import type { Thunk } from "./queue-watch.test.support.types.ts";

/**
 * The queue, watched: what it printed on its own stderr is read HERE, independently of the module, so "sent unchanged" compares the chairman's phone with the queue's
 * own words and not with the module's idea of them.
 * @param queue the port to watch; undefined is the module's default real port, which is not watched
 * @param events the list each dispatch is appended to
 */
export function recordingQueue(queue: QueuePort | undefined, events: string[]) {
  const watch = stderrWatch();
  if (queue === undefined) return { port: undefined, words: watch.words };
  const inner = queue;
  const port: QueuePort = { ...inner, promptOrQueue: (order) => { events.push("dispatch"); return watch.during(() => inner.promptOrQueue(order)); } };
  return { port, words: watch.words };
}

/** Holds what the queue printed during the last dispatch, and writes it through the real stderr once the dispatch is over. */
function stderrWatch() {
  let words = "";
  return {
    words: () => words,
    during<T>(order: Thunk<T>): T {
      const original = process.stderr.write;
      words = "";
      process.stderr.write = (chunk: string | Uint8Array) => { words += String(chunk); return true; };
      return thenReplayStderr(order, original, () => words);
    },
  };
}

/** Runs `order`, then puts `original` back and writes through it what `heard` says was printed meanwhile. */
function thenReplayStderr<T>(order: Thunk<T>, original: typeof process.stderr.write, heard: Thunk<string>): T {
  try {
    return order();
  } finally {
    process.stderr.write = original;
    process.stderr.write(heard());
  }
}
