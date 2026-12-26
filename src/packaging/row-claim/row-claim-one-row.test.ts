// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` here is a stub on PATH or an injected seam; nothing imported reaches the real one
/**
 * #2407: ONE INSTANCE, ONE ROW -- `row-claim`'s half (`ceo`, on the chairman's direction of 2026-09-24). The router's
 * half is `wake-one-row.test.ts`; "the offer alone is not the drain, the claim is the other half" (#2324) holds here
 * for the same reason: an instance told to claim the next Ready row by hand goes around any router.
 *
 * The fact arrives as `instance` -- what the instance holds or has held -- so `oneRowReason` and `claimRow` are called
 * with the roster they mean and read no host. The CLI reads it (`instanceNow`), which is what the last two tests drive as
 * THE COMMAND (`runCommand`, in this process): an injected seam is exactly what a deleted call goes around. The same
 * command as a child process is in `row-claim-command.e2e.test.ts`.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { oneRowReason } from "../../row-claim/runner-rule.ts";
import { claimRow } from "../../row-claim-program.ts";
import { openClaimHome, runRowClaim, type ClaimHome } from "../../row-claim/command-in-process.test.support.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { standInProjectTree } from "../../region-paths/project-tree.test.support.ts";
import type { RefusedClaim } from "../index.types.ts";
import type { ClaimCommandOptions, ClaimFakeOptions, ClaimInstance } from "./row-claim-one-row.types.ts";

standInProjectTree({ tracked: [], committed: false });

const ROW = 2407;
const REFUSAL = /one instance, one row/;

test("#2407 (3): a spare that holds or has held another row is refused, and the reason says what to do instead", () => {
  const reason = oneRowReason("worker-4", ROW, { spare: true, rows: [2378] });
  assert.ok(reason);
  assert.match(reason as string, REFUSAL);
  assert.match(reason as string, /worker-4 holds or has held #2378/);
  assert.match(reason as string, /this instance ends when #2378 closes and a new row gets a new instance/);
  assert.match(reason as string, /review and rework orders on the row you hold still reach you/);
  const several = oneRowReason("worker-4", ROW, { spare: true, rows: [2378, 2293, 2378] });
  assert.match(several as string, /#2378, #2293 /, "each row once, in the order held");
});

test("#2407 (3) POSITIVE CONTROLS: the same fixture is not refused with no other row, as a standing role, or on its own row", () => {
  assert.equal(oneRowReason("worker-4", ROW, { spare: true, rows: [] }), null, "a fresh instance takes the row it was spawned for");
  assert.equal(oneRowReason("worker-tooling", ROW, { spare: false, rows: [2378] }), null,
    "the standing three claim by hand until they retire: the rule keys on the roster's spare mark");
  assert.equal(oneRowReason("worker-4", ROW, { spare: true, rows: [ROW] }), null, "the row being claimed is not counted against itself");
  assert.equal(oneRowReason("worker-4", ROW, { spare: true, rows: [ROW, ROW] }), null);
});

afterEach(() => forgetActivation());

const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };
const claimAs = (session: string, instance: ClaimInstance, { alreadyMine = false }: ClaimFakeOptions = {}) => {
  claimFake(session, { alreadyMine });
  return claimRow(ROW, session, { run: noGh as never, moveStatus: () => ({ moved: true }), instance });
};
/**
 * The fake code host holding one row that is `ready` (or already the session's), which carries the claiming session's labels once the claim has written them. Its body and `blockedBy` reads fail: those
 * lookups return null and the claim's checks fail OPEN, which is what lets this fixture reach the one check under test without a seeded answer for each. `noGh` is the claim's `run`: it is for `git` and the
 * board snapshot, which `moveStatus` stands in for.
 * @param session the session that claims the row
 * @param options how the row starts
 * @param options.alreadyMine true when the row already carries this session's label and in-progress
 */
function claimFake(session: string, { alreadyMine = false } = {}) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = REPO;
  world.rows.set(ROW, fakeRow(world, ROW, { title: "A row", labels: alreadyMine ? ["ready", `session:${session}`, "in-progress"] : ["ready"] }));
  for (const read of ["bodyAndLabelsOf", "blockedByOf"]) world.failures.set(read, new Error("simulated: this fixture answers no body and no blockedBy"));
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world, writes: () => watched.calls.filter((call) => ["setRowLabels", "editRowLabels", "postRowComment"].includes(call.op)) };
}

test("#2407 (3) ACCEPTANCE: `claimRow` refuses a spare's second row, naming the rule, and NOTHING is written", () => {
  const fake = claimFake("worker-4");
  const got = claimRow(ROW, "worker-4", { run: noGh as never, moveStatus: () => ({ moved: true }), instance: { spare: true, rows: [2378] } });
  assert.equal(got.claimed, false);
  assert.match((got as RefusedClaim).reason, REFUSAL);
  assert.deepEqual(fake.writes(), [], "a refused claim leaves the row exactly as it found it");
  assert.deepEqual(fake.world.rows.get(ROW)!.labels, ["ready"]);
});

test("#2407 (3) POSITIVE CONTROLS through `claimRow`: a fresh spare claims, a standing role claims, and a spare RESUMING its own row claims", () => {
  assert.equal(claimAs("worker-4", { spare: true, rows: [] }).claimed, true, "the one row the instance is for");
  assert.equal(claimAs("worker-tooling", { spare: false, rows: [2378] }).claimed, true, "a standing role is not this rule's subject");
  assert.equal(claimAs("worker-4", { spare: true, rows: [2378, ROW] }, { alreadyMine: true }).claimed, true,
    "a row the instance already holds is not a NEW one, so it never reaches the rule -- even when it has held others");
  claimFake("worker-4");
  assert.equal(claimRow(ROW, "worker-4", { run: noGh as never, moveStatus: () => ({ moved: true }) }).claimed, true,
    "a caller that does not say is asked about nothing: the CLI is what asks");
});

const isRefused = (ran: ReturnType<typeof claimCommand>) => REFUSAL.test(ran.stdout);

/**
 * `row-claim claim 2407` as `session`, with the registry beside a wake ledger under a home of its own and `held` labelled on GitHub.
 * While a row is in review its label still names the instance, and no tick has recorded it yet; once it closes, the registry is the only account of it.
 * @param session the instance that runs the claim
 * @param options what the instance holds or has recorded
 * @param options.registry the registry file's entries for the instance, or left out for no registry
 * @param options.held the row numbers the instance holds, each labelled on GitHub
 */
function claimCommand(session: string, { registry, held = [] }: ClaimCommandOptions) {
  holdRows(session, held);
  return claimInHome(openClaimHome(), session, registry);
}

/**
 * Runs the claim in `home`, which is closed whatever it answers.
 * @param home the instance's home
 * @param session the instance that claims
 * @param registry the registry's entries, or left out for none
 */
function claimInHome(home: ClaimHome, session: string, registry?: Record<string, unknown>) {
  try {
    if (registry !== undefined) seedRegistry(home.registry, registry);
    return runRowClaim(["claim", String(ROW), `--session=${session}`]);
  } finally {
    home.close();
  }
}

/**
 * The code host with the row `ready` and unread for body and `blockedBy` (as `claimFake`), and the rows `held` carrying the session's labels.
 * @param session the instance the held rows are labelled with
 * @param held their numbers; the row asked for may be among them
 */
function holdRows(session: string, held: number[]): void {
  const { world } = claimFake(session);
  for (const number of held) world.rows.set(number, fakeRow(world, number, { title: "A held row", labels: [`session:${session}`, "in-progress"] }));
}

function seedRegistry(path: string, registry: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(registry)}\n`);
}

test("#2407 (1) THE COMMAND: an instance through claim, review and close is refused a second claim -- from the labels AND from the registry", () => {
  const inReview = claimCommand("worker-9", { held: [2378] });
  assert.match(inReview.stdout, /NOT CLAIMED: one instance, one row: worker-9 holds or has held #2378/, `stdout ${inReview.stdout} stderr ${inReview.stderr}`);
  assert.equal(inReview.status, 1);

  const closed = claimCommand("worker-9", { registry: { "worker-9": { spawnedAt: 1, rows: [2378] } } });
  assert.match(closed.stdout, /NOT CLAIMED: one instance, one row/, `the closed row is still a row this instance held; got ${closed.stdout}`);
  assert.equal(closed.status, 1);
});

test("#2407 (1) THE COMMAND, POSITIVE CONTROLS: a fresh instance, a standing role and another instance's registry line are not refused", () => {
  assert.equal(isRefused(claimCommand("worker-9", {})), false, "a new instance: nothing held, nothing recorded");
  assert.equal(isRefused(claimCommand("worker-9", { registry: { "worker-9": { spawnedAt: 1, rows: [] } } })), false,
    "registered at spawn with no row yet");
  assert.equal(isRefused(claimCommand("worker-9", { registry: { "worker-8": { spawnedAt: 1, rows: [2378] } } })), false,
    "the registry line is keyed by the instance: a neighbour's row is not this one's");
  assert.equal(isRefused(claimCommand("worker-tooling", { held: [2378], registry: { "worker-tooling": { spawnedAt: 1, rows: [2378] } } })),
    false, "a standing role holding a row and named in a registry is not a spare: the roster's mark decides");
  assert.equal(isRefused(claimCommand("worker-9", { held: [ROW], registry: { "worker-9": { spawnedAt: 1, rows: [ROW] } } })), false,
    "resuming the instance's own row is not a second one");
});
