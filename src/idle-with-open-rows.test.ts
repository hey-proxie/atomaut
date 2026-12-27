/**
 * The idle signal: no engineer holds a row and open rows exist that are not date-held, so the tick names each row and why it is not being built.
 * ATOMAUT_HOST is set before the tool is imported, so the tool's imports stay dynamic and after that assignment.
 */
import { after, test } from "node:test";
import { cpSync, writeFileSync, appendFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectoryForFile } from "./lib/temporary-fixture.ts";
import { standInForFile } from "./lib/stand-ins/stand-in-programs.test.support.ts";
import assert from "node:assert/strict";

const SCRATCH = temporaryDirectoryForFile("idle-with-open-rows-");
/**
 * The recorded project, a git repository: a row with a Region is compared against the checkout's own files (`git ls-files`).
 */
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("./packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
/**
 * `gh` logs every call and fails it, so a call the tick makes is counted whatever seam makes it. `git` lists the recorded project's own files, which is all the tick asks of it.
 */
const GH_LOG = join(SCRATCH, "gh-calls.log");
after(standInForFile(({ file, args }) => {
  if (file === "git" && args.includes("ls-files")) return { stdout: readdirSync(PROJECT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `${join(entry.parentPath, entry.name).slice(PROJECT.length + 1)}\0`).join("") };
  if (file === "git") return { status: 128 };
  if (file !== "gh") return undefined;
  appendFileSync(GH_LOG, `${args.join(" ")}\n`);
  return { status: 1 };
}));

const { idleWithOpenRowsReading, idleLine, IDLE_REASONS } = await import("./idle-with-open-rows.ts");
const { idleWithOpenRowsSignal } = await import("./org-health/board-truth-and-access-readings.ts");

const NOW = Date.parse("2026-10-07T07:00:00Z");
const ENGINEERS = ["worker-3905", "worker-3943"];
const FUTURE = "Not-before: 2026-10-20";
const row = (number: number, labels: string[], more: Record<string, unknown> = {}) => ({ number, labels: labels.map((name) => ({ name })), body: "", ...more });
const read = (openRows: unknown[], extra: Record<string, unknown> = {}) => idleWithOpenRowsReading({ now: NOW, engineers: ENGINEERS, openRows: openRows as never, ...extra });
const findings = (openRows: unknown[], extra: Record<string, unknown> = {}) => {
  const result = read(openRows, extra);
  assert.ok(result !== null && result.kind === "idle", JSON.stringify(result));
  return result.findings.map((f) => `${f.number}:${f.reason}`);
};

const tally = { nonEmpty: 0 };
const counted = (list: string[]) => { if (list.length > 0) tally.nonEmpty += 1; return list; };

test("all engineers idle with only backlog rows: one BACKLOG finding per row", () => {
  const rows = [row(1, ["backlog"]), row(2, ["backlog"]), row(3, ["parked"])];
  assert.deepEqual(counted(findings(rows)), ["1:BACKLOG", "2:BACKLOG", "3:PARKED"]);
});

test("idle with 8 date-held ready rows: NO finding, dateHeld 8, and the signal is clear (the rows are waiting correctly)", () => {
  const held = Array.from({ length: 8 }, (_, i) => row(100 + i, ["ready"], { body: i % 2 === 0 ? FUTURE : "Not-before: 2026-10-07T20:00:00Z" }));
  const result = read(held);
  assert.deepEqual(result, { kind: "idle", findings: [], dateHeld: 8 });
  assert.equal(idleWithOpenRowsSignal({ idle: result }).status, "clear");
  const lapsed = held.map((r) => ({ ...r, body: "Not-before: 2026-10-01" }));
  assert.equal(counted(findings(lapsed)).length, 8);
  assert.deepEqual(findings(lapsed).map((f) => f.split(":", 2)[1]), Array.from({ length: 8 }, () => "READY_UNOFFERED"));
});

test("a ready row blocked by a named OPEN row says BLOCKED_BY, and a CLOSED blocker is no reason (READY_UNOFFERED)", () => {
  const open = row(7, ["ready"], { blockedBy: { nodes: [{ number: 3920, state: "OPEN" }] } });
  const closed = row(8, ["ready"], { blockedBy: { nodes: [{ number: 3000, state: "CLOSED" }] } });
  assert.deepEqual(counted(findings([open, closed])), ["7:BLOCKED_BY #3920", "8:READY_UNOFFERED"]);
});

test("a ready row nothing explains is READY_UNOFFERED, named, and trips as the one defect first in the line", () => {
  const result = read([row(5, ["ready"]), row(6, ["backlog"]), row(9, ["backlog"])]);
  assert.ok(result?.kind === "idle");
  assert.deepEqual(counted(result.findings.map((f) => `${f.number}:${f.kind}`)), ["5:READY_UNOFFERED", "6:BACKLOG", "9:BACKLOG"]);
  const reading = idleWithOpenRowsSignal({ idle: result });
  assert.equal(reading.status, "tripped");
  assert.equal(reading.discriminator, "idle-with-open-rows@BACKLOG,READY_UNOFFERED:5");
  assert.match(reading.detail, /^no engineer holds a row, and 3 unoffered: 1 READY_UNOFFERED, 2 BACKLOG \| READY_UNOFFERED #5; BACKLOG #6; BACKLOG #9$/);
});

test("one engineer holding a row is null, and so is a claim naming NO session (absence is not proof); a lead's claim does not count", () => {
  const stock = [row(1, ["backlog"]), row(2, ["ready"])];
  const holding = row(3, ["in-progress", "session:worker-3905"]);
  const orchestrator = row(6, ["in-progress", "session:orchestrator"]);
  assert.equal(read([...stock, holding]), null);
  assert.equal(read([...stock, row(4, ["session:worker-3943"])]), null);
  assert.equal(read([...stock, row(5, ["in-progress"])]), null, "an unnamed holder is not an idle org");
  assert.equal(idleWithOpenRowsSignal({ idle: read([...stock, holding]) }).status, "clear");
  assert.deepEqual(counted(findings([...stock, orchestrator])), ["1:BACKLOG", "2:READY_UNOFFERED"]);
});

test("an answer: row, a Waiting-for: row, a lane, no state, two states, epic and the blocked label each say their own reason", () => {
  const rows = [
    row(10, ["ready", "answer:ceo"]),
    row(11, ["ready"], { body: "Waiting-for: closed #3920" }),
    row(12, ["ready", "lane:ceo"]),
    row(13, ["out-of-release"]),
    row(14, ["backlog", "parked"]),
    row(15, ["epic"]),
    row(16, ["blocked"]),
    row(17, ["ready", "lane:any"]),
  ];
  assert.deepEqual(counted(findings(rows)), ["10:ANSWER_OWED ceo", "11:WAITING_FOR closed #3920", "12:LANE ceo", "13:NO_STATE_LABEL", "14:TWO_STATE_LABELS backlog+parked", "15:EPIC", "16:BLOCKED_LABEL",
    "17:READY_UNOFFERED"]);
});

test("the gate's own shelving is named: a B4 overlap says which, any other shelving says SHELVED, and neither is READY_UNOFFERED", () => {
  const shelved = new Map([[20, "overlaps #3920, which already touches: src/a.mjs. B4: no two open"], [21, "overlaps the Region of #3905, a row already claimed"],
    [22, "has no `## Open-check` section -- `row-claim` refuses it"]]);
  const rows = [row(20, ["ready"]), row(21, ["ready"]), row(22, ["ready"]), row(23, ["ready"])];
  assert.deepEqual(counted(findings(rows, { shelved })),
    ["20:B4 overlaps #3920", "21:B4 overlaps #3905", "22:SHELVED has no `## Open-check` section", "23:READY_UNOFFERED"]);
});

test("a refused read is UNREAD and never an idle org: the signal says unknown and the tick names it", () => {
  const rows = idleWithOpenRowsReading({ now: NOW, engineers: ENGINEERS, openRows: null });
  assert.equal(rows?.kind, "unread");
  assert.equal(idleWithOpenRowsSignal({ idle: rows }).status, "unknown");
  const roster = idleWithOpenRowsReading({ now: NOW, engineers: null, openRows: [row(1, ["backlog"])] as never });
  assert.equal(roster?.kind, "unread");
  assert.equal(idleWithOpenRowsSignal({ idle: roster }).status, "unknown");
  const onlyBacklog = [row(1, ["backlog"])];
  assert.equal(counted(findings(onlyBacklog)).length, 1);
});

test("the line groups by reason with counts first, and a standing set is ONE order however many backlog rows are filed", () => {
  const line = idleLine(findings([row(1, ["backlog"])]).map((f) => ({ number: Number(f.split(":", 1)[0]), reason: f.split(":", 2)[1], kind: f.split(":", 2)[1] })), 8);
  assert.equal(line, "1 unoffered (8 date-held, not counted): 1 BACKLOG | BACKLOG #1");
  const oneRow = idleWithOpenRowsSignal({ idle: read([row(1, ["backlog"])]) });
  const threeRows = idleWithOpenRowsSignal({ idle: read([row(1, ["backlog"]), row(2, ["backlog"]), row(3, ["backlog"])]) });
  assert.equal(oneRow.discriminator, threeRows.discriminator);
  const twoKinds = idleWithOpenRowsSignal({ idle: read([row(1, ["backlog"]), row(4, ["parked"])]) });
  assert.notEqual(oneRow.discriminator, twoKinds.discriminator, "a new KIND of reason is a new order");
});

test("positive control: more than one case above produced a non-empty finding list", () => {
  assert.ok(tally.nonEmpty >= 2, `only ${tally.nonEmpty} case(s) produced findings, so an empty population could satisfy this file`);
  assert.ok(Object.values(IDLE_REASONS).includes("READY_UNOFFERED"));
});
