// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a run built in memory and a capture of this process's own log
/** What the tests of the sweep over hand-made stacks (HEY-44, HEY-89) share: a finished run that records no stack, and what the sweep's log said. */
import type { Entry } from "./queue/queue-entries-and-outcomes.ts";

/** A finished run of `key` on `branch` holding `url`, with no record of any stack, and `over` laid on it. */
export const finishedRun = ({ key, branch, url }: Readonly<{ key: string; branch: string; url: string }>, over: Record<string, unknown> = {}): Entry => ({
  ticket: { key, branch }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url }] }, pullStates: { [url]: "open" }, ...over,
}) as unknown as Entry;

/** What the sweep's log wrote while `act` ran, one entry per write to stderr. */
export async function logged(act: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  const capture = (chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; };
  process.stderr.write = capture as typeof process.stderr.write;
  await act().finally(() => { process.stderr.write = write; });
  return lines;
}
