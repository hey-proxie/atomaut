/** HEY-592: the monitoring command and tool, and the hook and briefs that lead a run to the command. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { COMMAND_TABLE } from "../../commands.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { MONITORING_LINE } from "../../ticket-mode/brief-text/brief-common.ts";
import { toolVerdict } from "../../ticket-mode/hook.ts";
import { briefText, planBriefText, reviewBriefText } from "../../ticket-mode/worker-files/worker-files.ts";
import { BoardRefusalError } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { Tool } from "../protocol.types.ts";
import { askErrors } from "./errors-tool.ts";
import type { BoardRig, ToolRig } from "./monitoring.test.types.ts";
import { monitoringAnswer, monitoringFailure } from "./monitoring-command.ts";
import { monitoringTools } from "./monitoring-tool.ts";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const line = { time: "2026-12-29T11:59:00Z", host: "agents", unit: "a.service", level: "error", text: "it broke\nhere" };
const logs = { since: NOW - 3_600_000, until: NOW, lines: [line], hidden: 2, cut: ["more than 1 lines matched: the newest 1 are kept"] };
const series = { since: NOW - 3_600_000, until: NOW, step: 60, cut: ["51 series matched: the first 50 are kept"],
  series: [{ labels: { __name__: "up", host: "agents" }, points: [[NOW / 1000 - 60, "3"], [NOW / 1000, "1"]] }, { labels: {}, points: [] }] };

test("HEY-592: logs prints the window, what was hidden and cut, and each line, and asks only what was given", async () => {
  const { client, asked } = board(logs);
  const text = await monitoringAnswer(["logs", "--host=agents", "--match=broke", "--limit=1", "--since=30m"], client, NOW);
  assert.equal(text, "1 line(s) from 2026-12-29T11:00:00Z to 2026-12-29T12:00:00Z.\nHidden: 2 row(s) that look like they hold a secret.\nCut: more than 1 lines matched: the newest 1 are kept.\n"
    + "2026-12-29T11:59:00Z agents a.service [error] it broke\n    here");
  assert.deepEqual(asked, [`/api/monitoring/read?kind=lines&host=agents&match=broke&limit=1&since=${NOW - 1_800_000}`]);
});

test("HEY-592: figures prints the step, the cut and a line for each series, and --json the answer as it is", async () => {
  const { client, asked } = board(series);
  const text = await monitoringAnswer(["figures", "--query=up", "--step=60", "--until=2026-12-29T12:00:00Z"], client, NOW);
  assert.equal(text, "2 series from 2026-12-29T11:00:00Z to 2026-12-29T12:00:00Z, a point every 60 s.\nCut: 51 series matched: the first 50 are kept.\n"
    + "up{host=\"agents\"}: 2 point(s), newest 1 at 2026-12-29T12:00:00Z, least 1, most 3\n{}: no point");
  assert.deepEqual(asked, [`/api/monitoring/read?kind=figures&query=up&step=60&until=${NOW}`]);
  assert.deepEqual(JSON.parse(await monitoringAnswer(["figures", "--query=up", "--json"], client, NOW)), series);
});

/** Asserts that the command refuses `argv` with exit 1 and its usage. */
async function assertUsage(argv: readonly string[]): Promise<void> {
  await assert.rejects(monitoringAnswer(argv, board(logs).client, NOW), (error: unknown) => {
    const { said, code } = monitoringFailure(error);
    return code === 1 && said.includes("usage: atomaut monitoring");
  }, argv.join(" "));
}

test("HEY-592: an argument the command does not take exits 1 with the usage, a read that cannot be answered exits 3", async () => {
  for (const argv of [[], ["raw"], ["logs", "--query=up"], ["figures", "--host=a"], ["logs", "--since=soon"]]) await assertUsage(argv);
  assert.equal(monitoringFailure(new BoardRefusalError(400, "level is info, warn or error")).code, 1);
  assert.deepEqual(monitoringFailure(new BoardRefusalError(502, "down")), { said: "atomaut monitoring: down\n", code: 3 });
});

/** The monitoring tool over a board that answers `answer`. */
function tool(answer: unknown): ToolRig {
  const { client, asked } = board(answer);
  const [only] = monitoringTools({ board: client, now: () => NOW });
  return { run: (commandArguments) => (only as Tool).call(commandArguments), asked };
}

/** A board that answers `answer`, and records the paths it was asked. */
function board(answer: unknown): BoardRig {
  const asked: string[] = [];
  return { asked, client: { read: (path) => (asked.push(path), Promise.resolve(answer)), send: () => Promise.reject(new Error("never sent")) } };
}

test("HEY-592: the tool counts both ends of a window back from its own clock", async () => {
  const { run, asked } = tool(logs);
  await run({ read: "logs", since: "30m", until: "10m" });
  assert.deepEqual(asked, [`/api/monitoring/read?kind=lines&since=${NOW - 1_800_000}&until=${NOW - 600_000}`]);
});

test("HEY-592: the command is one of atomaut's, with a program that is there", () => {
  const { program } = COMMAND_TABLE["monitoring"];
  assert.equal(program, "commands/mcp/monitoring-cli.ts");
  assert.ok(existsSync(new URL(`../../${program}`, import.meta.url)));
});

test("HEY-592: the tool says what was cut, takes the same fields and answers JSON with detail", async () => {
  const { run, asked } = tool(logs);
  const concise = await run({ read: "logs", level: "error", limit: 1, since: "30m" });
  assert.match(concise.text, /^1 line\(s\).*\nHidden: 2 .*\nCut: more than 1 lines matched/);
  assert.deepEqual(asked, [`/api/monitoring/read?kind=lines&level=error&limit=1&since=${NOW - 1_800_000}`]);
  const detailed = await run({ read: "logs", detail: true });
  assert.deepEqual(JSON.parse(detailed.text), logs);
  const figures = tool(series);
  const answer = await figures.run({ read: "figures", query: "up", step: 60 });
  assert.match(answer.text, /Cut: 51 series/);
  assert.deepEqual(figures.asked, ["/api/monitoring/read?kind=figures&query=up&step=60"]);
});

test("HEY-592: a concise answer drops the oldest lines first, and the tool refuses a read it does not have", async () => {
  const many = Array.from({ length: 100 }, (_, index) => ({ ...line, text: `line number ${index} ${"x".repeat(60)}` }));
  const { run } = tool({ ...logs, lines: many });
  const { text } = await run({ read: "logs" });
  assert.match(text, /line number 99 /);
  assert.doesNotMatch(text, /line number 0 /);
  const refused = await run({ read: "raw" });
  assert.deepEqual([refused.isError, refused.text], [true, "read must be logs or figures"]);
});

test("HEY-592: the hook lets a run use the command and refuses the route and the tool", () => {
  assert.deepEqual(toolVerdict("Bash", { command: "atomaut monitoring logs --match=held --since=24h" }), { code: 0, say: [] });
  const refused = toolVerdict("Bash", { command: "curl -s 'http://127.0.0.1:4747/api/monitoring/read?kind=lines' -H x-ticket-token:k" });
  assert.equal(refused.code, 2);
  assert.match(refused.say[0] ?? "", /atomaut monitoring/);
  assert.equal(toolVerdict("mcp__atomaut__monitoring", {}, { connectors: [/^mcp__.*/] }).code, 2);
});

test("HEY-592: the errors read is given longer than the board takes with a hung door and a slow journal", async () => {
  const waits: number[] = [];
  const client: BoardClient = { read: (_path, options) => (waits.push(options?.timeoutMs ?? 0), Promise.resolve({ since: NOW, failedUnits: [], errors: [] })), send: () => Promise.reject(new Error("never sent")) };
  await askErrors(client, { sinceMs: NOW });
  assert.deepEqual(waits, [35_000]);
});

test("HEY-592: the work, plan and review briefs name the command", () => {
  const ticket = { key: "A11-1", title: "t", description: "d", url: "https://linear.app/x/issue/A11-1", branch: "a11-1", status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 1 } as Ticket;
  const briefs = [
    briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: {}, worktreeCommand: "w", prOpenCommand: "pr:open" }),
    planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: {}, run: "x" } as unknown as Parameters<typeof planBriefText>[0]),
    reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [{ repo: "a/b", url: "https://github.com/a/b/pull/1" }], resumed: false }),
  ];
  assert.match(MONITORING_LINE, /`atomaut monitoring logs.*`atomaut monitoring figures/);
  for (const text of briefs) assert.ok(text.includes(MONITORING_LINE));
});
