// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `herdr` call here is an injected seam (`read`, `run`) and every row read is the fake code host's, from its world; nothing imported reaches the real one
/**
 * The host file is set FIRST, and the tool is imported AFTER it by the dynamic imports below: a keyed name is a member of a spare family only for a key the project declares (`familyMember`).
 */
import { test, after, afterEach } from "node:test";
import type { DeclarationFile } from "../../index.types.ts";
import type { CycleRecord, ReadDependencies, ReadRequest } from "./wake-teardown-keyed-rows.types.ts";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-teardown-keyed-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/row-claim-file-overlap-rule/project", import.meta.url)), PROJECT, { recursive: true });
const DECLARATION = join(PROJECT, ".agent-org", "project.json");
const declared = JSON.parse(readFileSync(DECLARATION, "utf8")) as DeclarationFile;
declared.tracker.push({ key: "agent-org", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 2 } });
writeFileSync(DECLARATION, JSON.stringify(declared));
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }], clones: { "agent-org": "/clones/agent-org" },
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { heldRowsOfSpare, heldRowsReadOncePerTick, endFinishedSpares } = await import("../../wake/ci-class-and-spares.ts");
const { spareInstances } = await import("../../wake/merge-queue-wait.ts");
const { withScopedPrOwners } = await import("../../work-gate/pr-owners.ts");
const { ownerOfPr } = await import("../../work-gate/pr-orders/pr-gate-readings.ts");
const { homeProjectDeclaration } = await import("../../project/project-config.ts");
const { forgetActivation, substituteCodeHost } = await import("../../plugins/active.ts");
const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
const { fakeRow } = await import("../../plugins/fakes/code-host-rows.ts");

afterEach(() => forgetActivation());

const AGENT_ORG = "a11ign/agent-org";
const KEYED = "worker-agent-org-522";
const UNKEYED = "worker-4874";
const T0 = Date.UTC(2026, 9, 10, 20, 0, 0);

/**
 * A reader that records what it was asked and answers `rows`; or, with `fail`, drives the runner it was handed and lets the failure through as `null`.
 * @param rows the rows the reader answers with, or null
 * @param fail the error the runner throws, when the read should fail
 */
function reader(rows: number[] | null, fail?: Error) {
  const asked: ReadRequest[] = [];
  const read = (session: string, exclude: number, dependencies: ReadDependencies = {}) => {
    asked.push({ session, exclude, deps: dependencies });
    if (fail === undefined) return rows;
    return answerOfFailingRead(rows, dependencies);
  };
  return { asked, read: read as never };
}

function answerOfFailingRead(rows: number[] | null, dependencies: ReadDependencies) {
  return heldRowsReadFails(dependencies) ? null : rows;
}

function heldRowsReadFails(dependencies: ReadDependencies) {
  try {
    dependencies.run?.(["read-held-rows"]);
    return false;
  } catch {
    return true;
  }
}

test("positive control: the fixture project DECLARES agent-org, so a keyed name is a spare-family member and not a stranger", () => {
  assert.equal(homeProjectDeclaration().tracker.find((t) => t.key === "agent-org")?.repo, AGENT_ORG);
  assert.deepEqual(spareInstances([{ label: KEYED }, { label: UNKEYED }]), [KEYED, UNKEYED]);
});

test("agent-org#4893 (1): a keyed holder's rows are read in ITS tracker, and an unkeyed one's in the first", () => {
  const keyed = reader([522]);
  assert.deepEqual(heldRowsOfSpare(KEYED, new Map(), { read: keyed.read }), [522]);
  assert.equal(keyed.asked[0].session, KEYED);
  assert.equal(keyed.asked[0].deps.repo, AGENT_ORG, "the row lives in agent-org, so the first tracker's list would answer `holds nothing` and end a working engineer");

  const unkeyed = reader([]);
  assert.deepEqual(heldRowsOfSpare(UNKEYED, new Map(), { read: unkeyed.read }), []);
  assert.equal(unkeyed.asked[0].deps.repo, undefined, "NEGATIVE CONTROL: the first tracker's engineer is read where it always was");
});

test("agent-org#4893 (4): a read that fails leaves a CAUSE -- the failing call's own stderr line -- never only `could not read`", () => {
  const down = Object.assign(new Error("Command failed: the held-rows read"),
    { stderr: "\nGraphQL: API rate limit already exceeded for user ID 328832207.\nmore\n" });
  const causes = new Map<string, string>();
  const failing = reader(null, down);
  assert.equal(heldRowsOfSpare(KEYED, causes, { read: failing.read, gh: () => { throw down; } }), null, "still null: a read that could not ask ends nothing");
  assert.equal(causes.get(KEYED), `${AGENT_ORG}: GraphQL: API rate limit already exceeded for user ID 328832207.`);

  const healthy = reader([522]);
  assert.deepEqual(heldRowsOfSpare(KEYED, causes, { read: healthy.read }), [522]);
  assert.equal(causes.has(KEYED), false, "a later good read clears the cause, so a stale one is never quoted");
});

test("agent-org#4893 (4): the line that leaves a session running names the session AND the cause", () => {
  const warned: string[] = [];
  const listed = [{ label: KEYED, status: "idle" }];
  endFinishedSpares(listed, { spares: [KEYED], registry: {}, now: T0, run: () => "{}", heldRows: () => null,
    unreadBecause: () => `${AGENT_ORG}: GraphQL: API rate limit already exceeded`, rowState: () => null, worktrees: () => [],
    record: () => {}, warn: (line: string) => { warned.push(line); } } as never);
  assert.equal(warned.length, 1);
  assert.match(warned[0], /could not read the rows "worker-agent-org-522" holds -- leaving it running \(a11ign\/agent-org: GraphQL: API rate limit already exceeded\)\./);
});

test("agent-org#4893 (3): a keyed session whose row is CLOSED is ended and its ledger line is written", () => {
  const closed: string[] = [];
  const cycles: CycleRecord[] = [];
  const run = (commandArguments: string[]) => {
    const said = commandArguments.join(" ");
    if (said.endsWith("workspace list")) return JSON.stringify({ result: { workspaces: [{ label: KEYED, workspace_id: "wK", agent_status: "idle" }] } });
    if (said.includes("workspace close")) closed.push(said);
    return "{}";
  };
  const listed = [{ label: KEYED, status: "idle" }];
  const got = endFinishedSpares(listed, { spares: spareInstances(listed), registry: { [KEYED]: { spawnedAt: T0 - 3_600_000, rows: [522] } }, now: T0, run,
    heldRows: () => [], rowState: () => "CLOSED", worktrees: () => [], record: (c: never) => { cycles.push(c); }, warn: () => {} } as never);
  assert.deepEqual(closed, ["--session org workspace close wK"]);
  assert.deepEqual(got.ended.map((c) => c.role), [KEYED]);
  assert.equal(cycles[0].clean, true);
});

test("agent-org#4893 (2): a red agent-org pull request with no label is OWNED by the keyed session holding the row it closes", () => {
  const rows = [{ number: 522, labels: [{ name: "in-progress" }, { name: `session:${KEYED}` }] }];
  const pr = { number: 713, repo: AGENT_ORG, headRefName: "agent/agent-org-deletes-its-agent-org-522", labels: [], closingIssuesReferences: [] };
  const [owned] = withScopedPrOwners([{ ...pr, body: "Closes agent-org#522" }], rows, { rowsRepo: AGENT_ORG });
  assert.deepEqual(ownerOfPr(owned), { session: KEYED, source: "closing-row" });

  const [other] = withScopedPrOwners([{ ...pr, body: "Closes agent-org#522" }], rows, { rowsRepo: "a11ign/a11ign" });
  assert.equal(ownerOfPr(other).source, "branch-row", "NEGATIVE CONTROL: read as the first tracker's rows the body line no longer names it, and only the branch suffix does");
});

/**
 * The first tracker's rows are the fake world's own, and `a11ign/agent-org`'s are its foreign rows.
 * @param failure the error the code host's `readClaimedRows` fails with, or none for a healthy read
 */
function trackersAsked(failure?: Error) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  const holding = (number: number, session: string) => fakeRow(world, number, { labels: ["in-progress", `session:${session}`] });
  world.rows.set(10, holding(10, "worker-4874"));
  world.rows.set(11, holding(11, "worker-4875"));
  world.foreignRows.set(`${AGENT_ORG}#522`, holding(522, KEYED));
  if (failure !== undefined) world.failures.set("readClaimedRows", failure);
  const asked: (string | undefined)[] = [];
  const read = host.rows!.readClaimedRows;
  host.rows!.readClaimedRows = (request) => { asked.push(request.repo); return read(request); };
  substituteCodeHost(host);
  return asked;
}

test("agent-org#942: a tick reads each tracker's in-progress rows once, and each spare takes its own from that list", () => {
  const asked = trackersAsked();
  const held = heldRowsReadOncePerTick();
  const causes = new Map<string, string>();
  assert.deepEqual(heldRowsOfSpare("worker-4874", causes, { read: held }), [10]);
  assert.deepEqual(heldRowsOfSpare("worker-4875", causes, { read: held }), [11]);
  assert.deepEqual(heldRowsOfSpare(KEYED, causes, { read: held }), [522]);
  assert.deepEqual(heldRowsOfSpare("worker-4876", causes, { read: held }), [], "a spare holding nothing reads [], not a failure");
  assert.deepEqual(asked, [undefined, AGENT_ORG], "NEGATIVE CONTROL: one read per tracker; a read per spare would ask four times");
});

test("agent-org#942: a failed read is the tick's answer for every spare on that tracker, with its cause, and is not asked again", () => {
  const asked = trackersAsked(Object.assign(new Error("Command failed: the held-rows read"), { stderr: "\nnetwork is unreachable\n" }));
  const held = heldRowsReadOncePerTick();
  const causes = new Map<string, string>();
  assert.equal(heldRowsOfSpare("worker-4874", causes, { read: held }), null);
  assert.equal(causes.get("worker-4874"), "the first tracker: network is unreachable");
  assert.equal(heldRowsOfSpare("worker-4875", causes, { read: held }), null, "still null: a failure is never `[]`");
  assert.equal(causes.get("worker-4875"), "the first tracker: network is unreachable", "the second spare is told the cause too, not `the answer was not a list of rows`");
  assert.equal(asked.length, 1, "the tracker was asked once in the tick");
});
