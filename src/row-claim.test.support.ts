/**
 * Split out of `src/row-claim.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: BODY, CLAIM_DEPS, FIRST_REPO, ROW, ROW_READS, ROW_WRITES, SCOPED, SECOND_BOARD, SECOND_REPO, SESSION, Seen, TRACKER, TWO_TRACKERS, WAITING_BODY, fakeGithub, git, heldKeyedRow, here, noGh, twoCheckouts, withReferenced, withReplaced.
 */
// @ts-check

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { substituteCodeHost } from "./plugins/active.ts";
import { REPO } from "./project-identity.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow } from "./plugins/fakes/code-host-rows.ts";
import { parseProjectDeclaration } from "./project-config.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "./board-snapshot.ts";
import { claimRecordComment, type Tracker } from "./row-claim.ts";

export const here = dirname(fileURLToPath(import.meta.url));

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

export type Seen = { op: string; repo: string | null };

export /** The code host operations that WRITE a row, and so whose repository a keyed claim must get right. */
const ROW_WRITES = ["setRowLabels", "editRowLabels", "ensureLabelIn", "postRowComment"];

export /** The operations that READ a row: whose repository a keyed claim must get right too. */
const ROW_READS = ["readRestRow", "readRestComments", "blockedByOf", "bodyAndLabelsOf"];

export /** `run` for a claim whose `gh` is the code host's: it is for `git` and the board snapshot only, so a `gh` through it is a loud mistake, and a claim handed it makes no batch of its own. */
const noGh = (cmd: string): string => {
  throw new Error(`a claim reached \`${cmd}\` through its run: GitHub is the code host's`);
};

export const CLAIM_DEPS = { run: noGh as never, drained: [], instance: { spare: false, rows: [] }, persistent: false };

export /** The fake, with the claim record a claim of SESSION leaves in the keyed tracker's repository, so a decline has a claim to release. */
function heldKeyedRow(seed: Parameters<typeof fakeGithub>[0]) {
  const record = claimRecordComment({ session: SESSION, branch: "agent/x-agent-org-575", worktree: "../wt-agent-org-575" });
  const gh = fakeGithub(seed);
  gh.second().say(record);
  return gh;
}

export /**
 * Two repositories that BOTH have an issue 575, so a write that went to the wrong one is a write to a real, wrong issue: the first tracker's is the fake code host's own repository (A11-160, step 7), the second's is
 * a foreign one. The fake's `rows` are watched: every operation that reads or writes a row is noted with the repository it was aimed at, and a Status move is kept whole (owner, board and address), since the fake
 * would put it on the home row of the same number.
 */
function fakeGithub(seed: { first?: string[], second?: string[], bodies?: { first?: string, second?: string }, referenced?: "open" | "closed" } = {}) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = FIRST_REPO;
  const row = (labels: string[], body: string) => fakeRow(world, ROW, { title: "A row", labels, body, onBoard: true });
  world.rows.set(ROW, row(seed.first ?? ["ready"], seed.bodies?.first ?? BODY));
  world.foreignRows.set(`${SECOND_REPO}#${ROW}`, row(seed.second ?? ["ready"], seed.bodies?.second ?? BODY));
  if (seed.referenced !== undefined) {
    // A pull request of the tracker's repository: `merged #1055` is true once it has merged.
    const merged = seed.referenced === "closed";
    world.rules.otherRepos.set(SECOND_REPO, new Map([[1055, { number: 1055, body: "", headRefName: "agent/x-1055", labels: [], isDraft: false, armed: false, merged, mergedAt: merged ? "2026-10-09T00:00:00Z" : null,
      createdAt: "2026-10-08T00:00:00Z", comments: [] }]]));
  }
  const seen: Seen[] = [];
  const moves: { owner: string; projectNumber: number; url: string; status: string }[] = [];
  const watched = Object.fromEntries(Object.entries(host.rows!).map(([name, member]) => {
    if (typeof member !== "function") return [name, member];
    return [name, (...args: unknown[]) => {
      const request = (args[0] ?? {}) as { repo?: string };
      if (name === "setProjectStatus") {
        const refusal = world.failures.get(name);
        if (refusal !== undefined) throw refusal;
        moves.push({ owner: (args[0] as any).owner, projectNumber: (args[0] as any).projectNumber, url: (args[0] as any).url, status: (args[0] as any).status });
        return undefined;
      }
      if (ROW_WRITES.includes(name) || ROW_READS.includes(name)) seen.push({ op: name, repo: request.repo ?? null });
      return (member as (...given: unknown[]) => unknown).apply(host.rows, args);
    }];
  }));
  substituteCodeHost({ ...host, rows: watched as unknown as typeof host.rows });
  const view = (held: FakeRow) => ({
    get labels() { return held.labels; },
    get state() { return held.state; },
    /** The bodies of its comments, oldest first. */
    get comments() { return held.comments.map((comment) => comment.body); },
    say: (body: string) => { held.comments.push({ id: world.nextCommentId++, body, createdAt: new Date(world.now()).toISOString() }); },
  });
  const first = () => view(world.rows.get(ROW)!);
  const second = () => view(world.foreignRows.get(`${SECOND_REPO}#${ROW}`)!);
  return {
    world, moves, first, second,
    /** What a claim wrote to rows, by operation and the repository it was aimed at. */
    get writes(): Seen[] { return seen.filter((call) => ROW_WRITES.includes(call.op)); },
    get reads(): Seen[] { return seen.filter((call) => ROW_READS.includes(call.op)); },
    forget: (key: string) => world.foreignRows.delete(key),
  };
}

export const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });

export /** Two repositories, each with its own bare origin holding `main`: the keyed one (`agent-org`) and the first tracker's checkout the process runs in. */
function twoCheckouts() {
  const dir = mkdtempSync(resolve(tmpdir(), "row-claim-clone-"));
  const make = (name: string, extraBranch?: string) => {
    const origin = resolve(dir, `${name}-origin.git`);
    const checkout = resolve(dir, name);
    git(dir, "init", "--quiet", "--bare", "--initial-branch=main", origin);
    git(dir, "clone", "--quiet", origin, checkout);
    for (const [key, value] of [["user.name", "probe"], ["user.email", "probe@example.invalid"], ["commit.gpgsign", "false"], ["gc.auto", "0"]]) git(checkout, "config", key, value);
    writeFileSync(resolve(checkout, "f.txt"), `${name}\n`);
    git(checkout, "add", "f.txt");
    git(checkout, "commit", "--quiet", "-m", name);
    git(checkout, "push", "--quiet", "origin", "main");
    if (extraBranch) git(checkout, "push", "--quiet", "origin", `main:refs/heads/${extraBranch}`);
    return checkout;
  };
  // The FIRST tracker's origin already holds a branch ending `-575` -- another repository's row 575, which #2014's rule must not read as this row's.
  return { dir, keyed: make("agent-org"), primary: make("a11y-witness", "agent/someone-elses-575") };
}

export /** A row the way the template writes one: prose, a fenced Region, an Acceptance command, and sections the hash must never read. */
const SCOPED = [
  "## What it is", "", "Prose the hash does not read.", "",
  "## Region", "", "```", "atomaut:src/row-claim.ts", "atomaut:src/row-claim.test.ts", "```", "",
  "## Acceptance", "", "```bash", "npx rstest run src/row-claim.test.ts", "```", "",
  "## Done-when", "", "1. merged", "",
  "## Open-check", "", "```", "true", "```", "",
].join("\n");

export const withReplaced = (from: string, to: string, body = SCOPED) => {
  assert.ok(body.includes(from), `the fixture carries ${JSON.stringify(from)}`);
  return body.replace(from, to);
};

export /** The fake, with the referenced item #1055 of the tracker's repository in `state`. */
const withReferenced = (state: "open" | "closed", seed: Parameters<typeof fakeGithub>[0]) => fakeGithub({ ...seed, referenced: state });

export const WAITING_BODY = `${BODY}\nWaiting-for: merged #1055\n`;
