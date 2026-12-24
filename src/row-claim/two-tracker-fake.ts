/**
 * The fake code host the row-claim tests run against: a first tracker's repository and a keyed tracker's, each holding a row 575, with the reads
 * and writes of each row recorded by the repository they were aimed at.
 */
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow } from "../plugins/fakes/code-host-rows.ts";
import { parseProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board/board-snapshot.ts";
import { claimRecordComment, type Tracker } from "../row-claim.ts";

export const FIRST_REPO = REPO;
export const SECOND_REPO = "a11ign/agent-org";
export const SECOND_BOARD = PROJECT_NUMBER + 1;
export const TWO_TRACKERS = parseProjectDeclaration(JSON.stringify({
  schema: 1,
  tracker: [
    { key: "", repo: FIRST_REPO, board: { owner: PROJECT_OWNER, number: PROJECT_NUMBER } },
    { key: "agent-org", repo: SECOND_REPO, board: { owner: PROJECT_OWNER, number: SECOND_BOARD } },
  ],
  code: [{ key: "", repo: FIRST_REPO }, { key: "agent-org", repo: SECOND_REPO }],
}));
export const TRACKER: Tracker = { key: "agent-org", repo: SECOND_REPO, board: { owner: PROJECT_OWNER, number: SECOND_BOARD } };

export const ROW = 575;
export const SESSION = "worker-agent-org-575";
export const BODY = "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";

type Seen = { op: string; repo: string | null };
type Host = ReturnType<typeof createFakeCodeHost>;
type World = Host["rowsWorld"];
type Move = { owner: string; projectNumber: number; url: string; status: string };
type Watch = { world: World; moves: Move[]; seen: Seen[]; rows: NonNullable<Host["rows"]> };
export type FakeSeed = { first?: string[], second?: string[], bodies?: { first?: string, second?: string }, referenced?: "open" | "closed" };

/** The code host operations that WRITE a row, and so whose repository a keyed claim must get right. */
export const ROW_WRITES = ["setRowLabels", "editRowLabels", "ensureLabelIn", "postRowComment"];
/** The operations that READ a row: whose repository a keyed claim must get right too. */
export const ROW_READS = ["readRestRow", "readRestComments", "blockedByOf", "bodyAndLabelsOf"];

/**
 * `run` for a claim whose `gh` is the code host's: it is for `git` and the board snapshot only, so a `gh` through it is a loud mistake, and a claim handed it makes no batch of its own.
 * @param cmd the program the claim tried to run through `run`
 */
export const noGh = (cmd: string): string => {
  throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`);
};

export const CLAIM_DEPS = { run: noGh as never, drained: [], instance: { spare: false, rows: [] }, persistent: false };

/**
 * The fake, with the claim record a claim of SESSION leaves in the keyed tracker's repository, so a decline has a claim to release.
 * @param seed the labels and bodies the fake starts with, as `fakeGithub` takes them
 */
export function heldKeyedRow(seed: FakeSeed) {
  const record = claimRecordComment({ session: SESSION, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575" });
  const gh = fakeGithub(seed);
  gh.second().say(record);
  return gh;
}

/**
 * Two repositories that BOTH have an issue 575, so a write that went to the wrong one is a write to a real, wrong issue: the first tracker's is the fake code host's own repository (A11-160, step 7), the second's is
 * a foreign one. The fake's `rows` are watched: every operation that reads or writes a row is noted with the repository it was aimed at, and a Status move is kept whole (owner, board and address), since the fake
 * would put it on the home row of the same number.
 * A pull request of the tracker's repository is `merged #1055` once it has merged.
 * @param seed what the two rows start with
 * @param seed.first the labels of the first tracker's row
 * @param seed.second the labels of the keyed tracker's row
 * @param seed.bodies the bodies of the two rows
 * @param seed.bodies.first the first tracker's row body
 * @param seed.bodies.second the keyed tracker's row body
 * @param seed.referenced whether the referenced pull request #1055 is open or closed
 */
export function fakeGithub(seed: FakeSeed = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = FIRST_REPO;
  seedRows(world, seed);
  const record: Watch = { world, moves: [], seen: [], rows: host.rows! };
  substituteCodeHost({ ...host, rows: watchedRows(record) as unknown as typeof host.rows });
  return handleFor(record);
}

function seedRows(world: World, seed: FakeSeed): void {
  const row = (labels: string[], body: string) => fakeRow(world, ROW, { title: "A row", labels, body, onBoard: true });
  world.rows.set(ROW, row(seed.first ?? ["ready"], seed.bodies?.first ?? BODY));
  world.foreignRows.set(`${SECOND_REPO}#${ROW}`, row(seed.second ?? ["ready"], seed.bodies?.second ?? BODY));
  if (seed.referenced !== undefined) {
    const merged = seed.referenced === "closed";
    world.rules.otherRepos.set(SECOND_REPO, new Map([[1055, { number: 1055, body: "", headRefName: "agent/x-1055", labels: [], isDraft: false, armed: false, merged, mergedAt: merged ? "2026-10-09T00:00:00Z" : null,
      createdAt: "2026-10-08T00:00:00Z", comments: [] }]]));
  }
}

function watchedRows(record: Watch) {
  return Object.fromEntries(Object.entries(record.rows).map(([name, member]) => [name, watchMember(name, member, record)]));
}

function watchMember(name: string, member: unknown, record: Watch): unknown {
  if (typeof member !== "function") return member;
  return (...args: unknown[]) => {
    const request = (args[0] ?? {}) as { repo?: string };
    if (name === "setProjectStatus") return moveStatus(name, record, args[0] as any);
    if (ROW_WRITES.includes(name) || ROW_READS.includes(name)) record.seen.push({ op: name, repo: request.repo ?? null });
    return (member as (...given: unknown[]) => unknown).apply(record.rows, args);
  };
}

function moveStatus(name: string, record: Watch, request: Move): undefined {
  const refusal = record.world.failures.get(name);
  if (refusal !== undefined) throw refusal;
  record.moves.push({ owner: request.owner, projectNumber: request.projectNumber, url: request.url, status: request.status });
  return;
}

function handleFor(record: Watch) {
  const { world, moves, seen } = record;
  const view = (held: FakeRow) => viewOf(held, () => world.nextCommentId++, () => new Date(world.now()).toISOString());
  return {
    world, moves,
    first: () => view(world.rows.get(ROW)!),
    second: () => view(world.foreignRows.get(`${SECOND_REPO}#${ROW}`)!),
    get writes(): Seen[] { return seen.filter((call) => ROW_WRITES.includes(call.op)); },
    get reads(): Seen[] { return seen.filter((call) => ROW_READS.includes(call.op)); },
    forget: (key: string) => world.foreignRows.delete(key),
  };
}

function viewOf(held: FakeRow, nextId: () => number, stamp: () => string) {
  return {
    get labels() { return held.labels; },
    get state() { return held.state; },
    get comments() { return held.comments.map((comment) => comment.body); },
    say: (body: string) => { held.comments.push({ id: nextId(), body, createdAt: stamp() }); },
  };
}
