import type { ProbeFacts, ProbeReading } from "../../../../src/plugins/contracts/code-host-rows-readouts.ts";
import type { AnsweringRun } from "../../../../src/plugins/contracts/code-host-rows-facts.ts";

const HTTP_OK = 200;

/**
 * One probe of `path`: conditional if a tag is held. `-i` COMES FIRST, then the condition, then the path. NEVER THROWS: a program that could not start or was cut answers no status. A 200 with a tag also says what its
 * body listed (`facts`); any other answer carries none.
 * What the caller decides from the reading (a 304 is no change, a 404 or 410 is a repository with no Actions, a 200 with a new tag is a change) stays in core, and the program is the `run` it is handed.
 * @param args the probe's path, the tag it is conditional on, and the runner
 * @param args.path the REST path probed
 * @param args.etag the tag held, or undefined for an unconditional probe
 * @param args.run the runner the probe is answered by
 */
export function probeOf({ path, etag, run }: { path: string; etag: string | undefined; run: AnsweringRun }): ProbeReading {
  const conditional = etag === undefined ? [] : ["-H", `If-None-Match: ${etag}`];
  const { stdout } = run(["api", "-i", ...conditional, path]);
  const answer = parseAnswer(stdout);
  return { ...answer, facts: answer.status === HTTP_OK && answer.etag !== null ? factsOf(stdout) : undefined };
}

/**
 * What a 200 body says besides its tag: the newest `updated_at` of the items it lists and how many there are. The body is the array of issues, or the `workflow_runs` of an Actions answer.
 * `undefined` when the body is neither, or an item has no readable `updated_at`: nothing is then confirmed, and so nothing is drift.
 * @param stdout the whole answer `gh api -i` printed: its header block, a blank line, and its body
 */
export function factsOf(stdout: string): ProbeFacts | undefined {
  const split = /\r?\n\r?\n/.exec(stdout);
  return split === null || split.index === undefined ? undefined : factsOfBody(stdout.slice(split.index + split[0].length));
}

/** What the JSON `body` of a 200 says: see {@link factsOf}. */
function factsOfBody(body: string): ProbeFacts | undefined {
  const parsed = jsonOrNull(body);
  const items: unknown = Array.isArray(parsed) ? parsed : (parsed as { workflow_runs?: unknown } | null)?.workflow_runs;
  return Array.isArray(items) ? newestUpdate(items) : undefined;
}

/** `text` parsed, or `null` when it is not JSON. */
function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The newest `updated_at` of `items` and their count; `undefined` when an item has no readable `updated_at`. */
function newestUpdate(items: unknown[]): ProbeFacts | undefined {
  const times = items.map((item) => Date.parse(updatedAtOf(item) ?? ""));
  if (!times.every(Number.isFinite)) return undefined;
  let newestMs = -Infinity;

  for (const [index, ms] of times.entries()) {
    if (!(index in times)) {
      continue;
    }

    newestMs = Math.max(newestMs, ms);
  }
  return { newest: updatedAtOf(items[times.indexOf(newestMs)]) ?? null, count: items.length };
}

/** The `updated_at` of `item` when it is a string, else `undefined`. */
function updatedAtOf(item: unknown): string | undefined {
  const at: unknown = (item as { updated_at?: unknown } | null)?.updated_at;
  return typeof at === "string" ? at : undefined;
}

/**
 * The status and the tag of the `-i` header block of a `gh api` answer. The status is read off that header block, never off the exit code, since `gh api` exits 1 on a 304.
 * The tag is read without its `W/` prefix, which is what core stores and sends back: a conditional request with the prefix comes back 200, not 304.
 * @param stdout the answer's text, as `gh api -i` printed it
 */
export function parseAnswer(stdout: string): Pick<ProbeReading, "status" | "etag"> {
  const status = /^HTTP\/[\d.]+ (\d{3})/m.exec(stdout);
  const etag = /^etag: *(?:W\/)?("[^"\r\n]*")/im.exec(stdout);
  return { status: status === null ? null : Number(status[1]), etag: etag === null ? null : etag[1] };
}
