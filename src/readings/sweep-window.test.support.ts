/** The fixtures the tests of `sweep-window.test.ts` share with the tests moved out of it. */

import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowPull } from "../plugins/fakes/code-host-rows.ts";
import type { SeedRest, SweepComment } from "./sweep-window.test.support.types.ts";

export const MIN = 60_000;

export const TRACKER = "a11ign/a11ign";

export const AGENT_ORG = { key: "agent-org", repo: "a11ign/agent-org" };

export const SWEEP = 4389;

export const ASKER = 5000;

export const rowBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n\nSweep: one rename, or concurrent edits conflict\n`;

export const plainBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n`;

export const listed = (body: string) => ({
  number: SWEEP, labels: [{ name: "in-progress" }, { name: "session:worker-4389" }], body, blockedBy: { nodes: [] },
});

/**
 * A claim record comment, posted `minutesAgo` minutes before now by `session`. A sweep's window starts at its claim record, so a sweep with no claim record has no start.
 * @param minutesAgo how long before now the claim was made, in minutes
 */
export const claimRecord = (minutesAgo: number) => ({
  body: `<!-- row-claim: claim record -->\n**Claim record** -- claimed by \`worker-4389\`.`, createdAt: new Date(Date.now() - minutesAgo * MIN).toISOString(), author: { login: "a11ign-ai-workers" },
});

export const sweepPr = (minutesAgo: number) => ({
  number: 529, changedFiles: 1, headRefName: "agent/rename-4389", body: `Closes ${TRACKER}#${SWEEP}`, created_at: new Date(Date.now() - minutesAgo * MIN).toISOString(),
  files: [{ path: "src/a.ts" }], labels: [],
});

/**
 * The pull request the world holds for what the sweep's pull request is: open, naming the row it closes, with the files it changes.
 * @param pr the sweep's pull request, as `sweepPr` makes it
 */
export const pullOf = (pr: ReturnType<typeof sweepPr>) => ({ number: pr.number, body: pr.body, headRefName: pr.headRefName, labels: [] as string[], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: pr.created_at,
  comments: [] as string[], files: pr.files.map((file) => file.path) });

export const sweepRow = listed(rowBody("atomaut:src/"));

/**
 * The fake code host the claim runs on: the sweep rows (claimed, with the comments the claim record is read from), the asker's row with the Region it asks for, and the open pull requests. It RECORDS the writes
 * the code host was asked for (`written`: the bodies of the comments posted on any row since), so a row write can be counted.
 * The sweep's pull request is in the code repository, so its files are read there. Open pull requests are read over REST, which spends the core pool rather than the GraphQL pool the managers App shares.
 * @param options the sweep rows, the comments, the pull requests and the asker's Region
 * @param options.sweeps the sweep rows, each one claimed
 * @param options.comments the comments the claim record is read from
 * @param options.prs the open pull requests of the code repository
 * @param options.asker the Region the asker's row names
 */
export function claimWorld({ sweeps, comments, prs = [], asker = ["atomaut:src/b.ts"] }: {
  sweeps: ReturnType<typeof listed>[]; comments: SweepComment[]; prs?: ReturnType<typeof sweepPr>[]; asker?: string[];
}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = TRACKER;
  seedAsker(world, asker);
  seedRest(world, { sweeps, comments, prs });
  const written = writtenSince(world);
  substituteCodeHost(host);
  return { world, written };
}

/**
 * @param world the fake's world
 * @returns the bodies of the comments its rows gain from now on
 */
function writtenSince(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"]) {
  const before = new Map([...world.rows].map(([number, row]) => [number, row.comments.length]));
  return { get all(): string[] { return [...world.rows].flatMap(([number, row]) => row.comments.slice(before.get(number) ?? 0).map((comment) => comment.body)); } };
}

/**
 * @param world the fake's world, already set to the first tracker's repository
 * @param asker the Region files of the row that asks
 */
function seedAsker(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], asker: string[]) {
  world.rows.set(ASKER, fakeRow(world, ASKER, { title: "A row", body: plainBody(...asker) }));
}

/**
 * @param world the fake's world
 * @param given the sweep rows, their comments and the pull requests
 * @param given.sweeps the sweep rows
 * @param given.comments the comments each carries
 * @param given.prs the pull requests
 */
function seedRest(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], { sweeps, comments, prs }: SeedRest) {
  seedSweeps(world, sweeps, comments);
  seedPulls(world, prs);
}

/**
 * @param world the fake's world
 * @param prs the pull requests of the first repository and of the code repository
 */
function seedPulls(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], prs: ReturnType<typeof sweepPr>[]) {
  const codeRepositoryPulls = new Map<number, ReturnType<typeof pullOf>>();
  for (const pr of prs) recordPull(world.pulls, codeRepositoryPulls, pr);
  world.rules.otherRepos.set(AGENT_ORG.repo, codeRepositoryPulls);
}

export function recordPull(pulls: Map<number, FakeRowPull>, codeRepositoryPulls: Map<number, ReturnType<typeof pullOf>>, pr: ReturnType<typeof sweepPr>) {
  const pull = pullOf(pr);
  pulls.set(pr.number, pull);
  codeRepositoryPulls.set(pr.number, pull);
}

/**
 * @param world the fake's world
 * @param sweeps the sweep rows it is given
 * @param comments the comments each sweep row carries
 */
function seedSweeps(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], sweeps: ReturnType<typeof listed>[], comments: SweepComment[]) {
  for (const sweep of sweeps) {
    world.rows.set(sweep.number, fakeRow(world, sweep.number, { body: sweep.body, labels: sweep.labels.map((label) => label.name),
      comments: comments.map((comment, i) => ({ id: i + 1, body: comment.body, createdAt: comment.createdAt, author: comment.author?.login })) }));
  }
}
