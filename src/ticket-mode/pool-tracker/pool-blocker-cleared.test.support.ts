// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker and the clock are all injected; nothing is spawned
/** What the tests of a parked needs-human run share (A11-258, HEY-108): a pool over the in-memory tracker and code host, and the run NBF-1 parked on a question. */
import { poolFixture } from "../pool/pool-fixture.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PullState, TicketSource } from "../ticket-source/source.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

export const PR = "https://github.com/a11ign/agent-org/pull/1885";
export const QUESTION = "the reviewer's CHANGES_REQUESTED at e0adb383 stands: a person must dismiss that review so the merge can proceed";

/** NBF-1 over the in-memory tracker, in progress, with the operations the sweep uses; the pool reads time from `now`. */
export function world(now: () => number = () => 100) {
  const tracker = createFakeTracker([fakeTicket("NBF-1", { status: "In Progress", statusType: "started" })]);
  const { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState } = tracker;
  const source: TicketSource = { assigned, read, download, keywords, stateTypes, pullStates, claim, claims, complete, comment, moveToWorkingState };
  const made = poolFixture({ keys: ["NBF-1"], now });
  const codeHost = createFakeCodeHost();
  return { ...made, tracker, codeHost, pool: made.restart({ source, codeHost }) };
}

export type World = ReturnType<typeof world>;

export type Parked = Readonly<{ reason?: string; held?: boolean; state?: PullState; body?: string | null; linked?: boolean }>;

/**
 * NBF-1's run, finished `needs-human` and parked in workspace w1, as `end` leaves it. It holds the pull request at {@link PR} as a round's `review` (A11-248's shape), unless `parked.held` is false; the tracker links it in `parked.state`
 * unless `parked.linked` is false (HEY-108: a pull request of a repository that moved), and the code host holds its merged `parked.body` (none for `null`). `made` is the world; the question is `parked.reason`, and `parked` is `{ }` for the defaults.
 */
export function parkedNeedsHuman(made: World, parked: Parked = {}): void {
  const { reason = QUESTION, held = true, state = "merged", linked = true, body = "Refs NBF-1\n\nPartial: step 1 of 2: the board releases it; step 2 remains" } = parked;
  const [entry] = made.store.get().entries;
  if (body !== null) seedMerged(made.codeHost, PR, body);
  made.store.set({ ...made.store.get(), entries: [{ ...entry, phase: "finished", workspace: "w1", pane: "w1:p1", finishedAt: 100, outcome: { kind: "needs-human", reason },
    ...(held ? { review: [{ repo: "agent-org", url: PR }] } : {}) }] });
  if (linked) made.tracker.linkPull("NBF-1", PR, state);
}

/** The pull request at `url`, as `codeHost` holds it once it merged, with `body`. */
export function seedMerged(codeHost: World["codeHost"], url: string, body: string): void {
  seedPullAt(codeHost, url, { body, state: "merged" });
}

/** The pull request at `url`, as `codeHost` holds it in the `state` of `held`, with the `body` of `held`. */
export function seedPullAt(codeHost: World["codeHost"], url: string, held: Readonly<{ body: string; state: "open" | "merged" | "closed" }>): void {
  const [, repository, number] = /github\.com\/(.+)\/pull\/(\d+)$/.exec(url)!;
  const { body, state } = held;
  codeHost.seedPull(repository, Number(number), { state, body, findings: { title: `Pull request ${number}`, number: Number(number), body, sections: [] } });
}

/** The run of the world `made`. */
export const run = (made: World): Entry => made.store.get().entries[0];

/** The run of `made` as the sweep leaves it, less what every sweep records (the tracker's state and the pull requests' states): so a run left alone compares equal to itself. */
export const kept = (made: World): string => JSON.stringify((({ trackerState: _state, pullStates: _pulls, ...rest }) => rest)(run(made)));

/** The calls of `made`'s herdr that closed a workspace. */
export const closed = (made: World): string[][] => made.herdr.calls.filter((args) => args.includes("workspace") && args.includes("close"));

/** What the board writes to its log while `act` runs. */
export async function logged(act: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  await actWhileCapturing(lines, act);
  return lines;
}

/** Run `act` with what is written to stderr put in `lines`. */
async function actWhileCapturing(lines: string[], act: () => Promise<void>): Promise<void> {
  const restore = captureStderr(lines);
  try {
    await act();
  } finally {
    restore();
  }
}

/** Put what is written to stderr in `lines`, until the function returned is called. */
function captureStderr(lines: string[]): () => void {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}
