import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { READY_FILE } from "../worker-files/worker-files.ts";
import { readTicketContext } from "./pr-open-ticket.ts";
import { ticketPaperworkOf } from "./pr-open-ticket/ticket-region.ts";
import { BODY, BRANCH, gitFor, KEY, open, REGION, ticket, TREE } from "./pr-open-ticket-fixture.ts";
import type { ScratchBody, SettingsReader } from "./pr-open-ticket-ticket-reads.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

/**
 * A host file in `directory` that names the plan files of a ticket, and the settings it reads from it.
 * @param directory the folder the host file is written in
 */
function planHost(directory: string): SettingsReader {
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "agent-org": TREE }, stateDir: join(directory, "state"), tickets: { worktreeRoot: "/work/.tickets", linearKey: { path: "/keys/linear" },
    plan: String.raw`-plan-[^/]*\.md$` } }));
  return () => parseTicketSettings(JSON.parse(readFileSync(host, "utf8")));
}

test("A11-74: a ticket that cannot be read refuses the create, and its Region is the description with the plan files attached to it", () => withScratchDirectory("pr-open-ticket-test-", async (directory) => {
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "agent-org": TREE }, stateDir: join(directory, "state"), tickets: { worktreeRoot: "/work/.tickets", linearKey: { path: "/keys/linear" },
    plan: String.raw`-plan-[^/]*\.md$` } }));
  const settings = () => parseTicketSettings(JSON.parse(readFileSync(host, "utf8")));
  const description: Ticket = { key: KEY, title: "t", description: "Fix the thing.", url: "https://linear.app/x", branch: BRANCH, status: "Todo", statusOrder: 0,
    team: "A11", project: null, priority: 3, parent: null };
  const planned = (files: Record<string, string>, extra: Partial<TicketSource> = {}): TicketSource => {
    const tracker = createFakeTracker([description]);
    for (const [name, text] of Object.entries(files)) tracker.attach(KEY, name, text);
    return { ...tracker, ...extra };
  };
  const environment = { ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH };

  const read = await readTicketContext(environment, { settings, git: gitFor(), exists: () => false,
    source: () => planned({ [`attachment-1-${KEY}-0001-plan-x.md`]: `${REGION.replace("src/x.ts", "src/plan.ts")}`, "attachment-2-notes.md": "## Region\n\n```\nsrc/notes.ts\n```\n" }) });
  assert.match(read.regionText, /Fix the thing\./);
  assert.match(read.regionText, /src\/plan\.ts/, "a plan file's Region is read");
  assert.doesNotMatch(read.regionText, /src\/notes\.ts/, "a file that is not a plan is ignored");
  assert.equal(read.treeKey, "agent-org");
  assert.equal(read.readyRun, false);

  await assert.rejects(readTicketContext(environment, { settings, git: gitFor(), source: () => planned({}, { read: async () => null }) }),
    /the tracker has no ticket A11-74/, "a ticket the tracker does not have refuses");
  await assert.rejects(readTicketContext(environment, { settings, git: gitFor(), source: () => planned({}, { read: async () => { throw new Error("Linear answered 500"); } }) }),
    /Linear answered 500/, "a tracker that cannot be asked refuses");
}));

test("A11-125: a plan with only a Paths section is the Region pr:open checks, read before the ticket's own, and a plan with both sections is read from Paths alone", () => withScratchDirectory("pr-open-ticket-paths-", async (directory) => {
  const settings = planHost(directory);
  const description: Ticket = { key: KEY, title: "t", description: "Fix the thing.\n\n## Region\n\n```\nagent-org:src/from-description.ts\n```", url: "https://linear.app/x", branch: BRANCH,
    status: "Todo", statusOrder: 0, team: "A11", project: null, priority: 3, parent: null };
  const planned = (files: Record<string, string>): TicketSource => {
    const tracker = createFakeTracker([description]);
    for (const [name, text] of Object.entries(files)) tracker.attach(KEY, name, text);
    return tracker;
  };
  const environment = { ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH };
  const pathsPlan = "## Paths\n\n- `agent-org:src/from-paths.ts`\n";
  const both = `${pathsPlan}\n## Region\n\n\`\`\`\nagent-org:src/from-region.ts\n\`\`\`\n`;

  const paths = await readTicketContext(environment, { settings, git: gitFor(), exists: () => false, source: () => planned({ [`attachment-1-${KEY}-0001-plan-x.md`]: pathsPlan }) });
  assert.equal(declaredRegionFiles(paths.regionText, { rootFiles: new Set() })?.includes("agent-org:src/from-paths.ts"), true, "the plan's Paths is the Region");
  assert.equal(paths.regionFrom, "the plan's `## Paths`");
  assert.equal(declaredRegionFiles(paths.regionText, { rootFiles: new Set() })?.includes("agent-org:src/from-description.ts"), false, "the description's Region is not the one read");

  const bothRead = await readTicketContext(environment, { settings, git: gitFor(), exists: () => false, source: () => planned({ [`attachment-1-${KEY}-0001-plan-x.md`]: both }) });
  assert.deepEqual(declaredRegionFiles(bothRead.regionText, { rootFiles: new Set() }), ["agent-org:src/from-paths.ts"], "a plan with both sections is read from Paths alone");

  const noPaths = await readTicketContext(environment, { settings, git: gitFor(), exists: () => false, source: () => planned({}) });
  assert.deepEqual(declaredRegionFiles(noPaths.regionText, { rootFiles: new Set() }), ["agent-org:src/from-description.ts"], "a ticket with no Paths anywhere is read as before");
  assert.equal(noPaths.regionFrom, "the ticket's `## Region`");
}));

test("HEY-527, HEY-587: the step paths are read from the current plan alone, for pr:open and for the paperwork check", () => withScratchDirectory("pr-open-ticket-steps-", async (directory) => {
  const settings = planHost(directory);
  const tracker = createFakeTracker([{ key: KEY, title: "t", description: "Fix the thing.", url: "https://linear.app/x", branch: BRANCH, status: "Todo", statusOrder: 0, team: "A11", project: null, priority: 3, parent: null }]);
  tracker.attach(KEY, `attachment-1-${KEY}-0001-plan-x.md`, step(1, "first"));
  tracker.attach(KEY, `attachment-2-${KEY}-0002-plan-x.md`, `${step(1, "later")}\n${step(2, "second")}`);
  const expected = { "1": ["agent-org:src/later.ts"], "2": ["agent-org:src/second.ts"] };

  const read = await readTicketContext({ ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH }, { settings, git: gitFor(), exists: () => false, source: () => tracker });
  assert.deepEqual(read.stepPaths, expected);
  const paperwork = await ticketPaperworkOf(KEY, settings(), () => tracker);
  assert.deepEqual(paperwork.stepPaths, expected);
}));

test("A11-125: pr:open's pass line says which section the Region came from", () => {
  const result = open(["--body", BODY, "--title", "fix: the thing"], { ticket: ticket({ regionText: "## Region\n\n```\nagent-org:src/x.ts\n```\n", regionFrom: "the plan's `## Paths`" }) });
  assert.equal(result.code, 0, result.refused);
  assert.match(result.said, /REGION: 1 changed path\(s\) against A11-74's Region .* 1 inside.* The Region is read from the plan's `## Paths`\./);
});

test("A11-74: the run's folder and drafts setting come from the host file named by ATOMAUT_TICKET_HOST, and the ready mark beside its outcome", () => withScratchDirectory("pr-open-ticket-host-", async (directory) => {
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { "agent-org": TREE }, stateDir: join(directory, "state"), tickets: { worktreeRoot: "/wt", linearKey: { path: "/keys/linear" } } }));
  const tracker: TicketSource = createFakeTracker();
  const environment = { ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH, ATOMAUT_TICKET_HOST: host };
  const isReadyMark = (path: string) => path === join(directory, "state", "tickets", KEY, READY_FILE);
  const placed = await readTicketContext(environment, { git: gitFor(), source: () => ({ ...tracker, read: async () => ({ key: KEY, title: "t", description: "", url: "", branch: BRANCH, status: "", statusOrder: 0, team: "A11", project: null, priority: 3, parent: null }), download: async () => [] }), exists: isReadyMark });
  assert.equal(placed.folder, `/wt/${KEY}`, "the worktrees are made under the host file's worktreeRoot");
  assert.equal(placed.readyRun, true, "the ready mark beside the run's outcome file is the drafts setting");
  assert.equal(placed.hasChangesets, false);
}));

/** The plan's section for step `number` of 2, whose one path is the source file named `file`. */
function step(number: number, file: string): string {
  return `### Step ${number} of 2: part\n\n- \`agent-org:src/${file}.ts\`\n`;
}

async function withScratchDirectory(prefix: string, body: ScratchBody): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    await body(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
