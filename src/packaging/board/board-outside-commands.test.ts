/**
 * agent-org#1574: the second actor through the real commands (`board-outside.test.ts` holds the flag, the reads and the workflow). Each command's `main` runs here over a project of this file's own,
 * whose `decisions.json` each case writes, with a `gh` that answers only the three reads and logs every call.
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { exitCodeOf } from "../../lib/processes/command-end.ts";
import type { CommandEntry } from "../../lib/processes/command-end.types.ts";
import { asProgram, crashingAsNode, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { CommandSwitches, TodaysPosting } from "./board-outside-commands.types.ts";

const SCRATCH = temporaryDirectoryForFile("board-outside-commands-");
const project = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), project, { recursive: true });
mkdirSync(join(project, ".agent-org"), { recursive: true });
const host = join(SCRATCH, "host.json");
writeFileSync(host, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), gh: { workers: SCRATCH, leads: SCRATCH, leadsHeader: [], leadsWorkspaces: [] }, primary: "test", projects: [{ id: "test", checkout: project }] }));
process.env.ATOMAUT_HOST = host;

const { editionTitle, main: discussionMain } = await import("../../board/board-discussion.ts");
const { main: reportMain } = await import("../../board/board-report.ts");
const { main: documentMain } = await import("../../board/board-document.ts");
const COMMANDS = {
  "board/board-report.ts": reportMain,
  "board/board-document.ts": documentMain,
  "board/board-discussion.ts": discussionMain,
};
/** Ends as the command's entry file does, on the code the command `main` answers. */
const ending = async (main: CommandEntry) => void (process.exitCode = await exitCodeOf(main));
/** `board:report --post` for the one issue the cases name, run as `main` is handed its words. */
const handedReportPost = () => crashingAsNode(() => ending(() => reportMain(["--post", "--issue=20"])))();

async function assertLooksForSummary(name: string, run: CommandSwitches) {
  const done = await runCommand("board/board-document.ts", ["--discussion"], run);
  assert.doesNotMatch(done.out, /nothing written/, name);
  assert.notEqual(done.status, 0, `${name}: with no committed summary for today the command refuses rather than skipping (${done.err.slice(0, 120)})`);
}

/**
 * One command over the switches under test, and the `gh` calls it made.
 * @param program the command's file, relative to src
 * @param commandArguments the command-line arguments
 * @param switches the switches under test
 */
async function runCommand(program: keyof typeof COMMANDS, commandArguments: string[], switches: CommandSwitches) {
  const { flag, event, posted, edition } = switches;
  writeFileSync(join(project, ".agent-org", "decisions.json"), JSON.stringify({ "outside.board": flag }));
  const calls: string[] = [];
  const entry = asProgram(new URL(`../../${program}`, import.meta.url), commandArguments, () => crashingAsNode(() => ending(COMMANDS[program]))());
  const done = await answeringPrograms(fakeGh(calls, { posted, edition }), () => inProcess(entry, { GH_TOKEN: "none", GITHUB_EVENT_NAME: event }, project));
  return { status: done.status, out: done.stdout, err: done.stderr, calls };
}

/** A `gh` that logs each call in `calls` and answers the comments count, the categories and the editions that `given` says exist. */
function fakeGh(calls: string[], given: TodaysPosting): StandIn {
  return ({ file, args }) => {
    if (file !== "gh") return file === "git" ? { status: 128, stderr: "fatal: no git here\n" } : undefined;
    calls.push(args.join(" ").slice(0, 200));
    return answerTo(args.join(" "), given);
  };
}

function answerTo(joined: string, { posted, edition }: TodaysPosting) {
  if (/issues\/\d+\/comments/.test(joined)) return { stdout: posted ? "1\n" : "0\n" };
  if (joined.includes("discussionCategories")) return { stdout: JSON.stringify({ data: { repository: { id: "R", discussionCategories: { nodes: [{ id: "C", slug: "board-editions" }] } } } }) };
  if (joined.includes("discussions(")) return { stdout: JSON.stringify({ data: { repository: { discussions: { nodes: edition ? [todaysEdition()] : [] } } } }) };
  return { status: 1, stderr: `fake gh: unrouted ${joined.slice(0, 80)}\n` };
}

const todaysEdition = () => ({ id: "D", title: editionTitle(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date())), url: "https://github.com/x/y/discussions/9" });

const writes = (calls: string[]) => calls.filter((c) => /issue comment|createDiscussion|updateDiscussion/.test(c));

test("#1574: board:report --post on a scheduled run with the flag on and the edition posted collects nothing and posts nothing", async () => {
  const done = await runCommand("board/board-report.ts", ["--post", "--issue=20"], { flag: true, event: "schedule", posted: true, edition: false });
  assert.equal(done.status, 0, done.err);
  assert.match(done.out, /already on issue 20; nothing posted/);
  assert.equal(done.calls.length, 1, "the only call is the one comments read");
  assert.match(done.calls[0], /issues\/20\/comments/);
  assert.deepEqual(writes(done.calls), []);
});

test("#1574: the same command goes on when it should: the edition is not posted, the run is a dispatch, the flag is off, or there is no event", async () => {
  const goesOn = (done: Awaited<ReturnType<typeof runCommand>>) => !/nothing posted/.test(done.out) && done.calls.some((c) => !/issues\/\d+\/comments/.test(c));
  assert.ok(goesOn(await runCommand("board/board-report.ts", ["--post", "--issue=20"], { flag: true, event: "schedule", posted: false, edition: false })), "not posted yet");
  assert.ok(goesOn(await runCommand("board/board-report.ts", ["--post", "--issue=20"], { flag: true, event: "workflow_dispatch", posted: true, edition: false })), "a dispatch");
  assert.ok(goesOn(await runCommand("board/board-report.ts", ["--post", "--issue=20"], { flag: false, event: "schedule", posted: true, edition: false })), "flag off");
  assert.ok(goesOn(await runCommand("board/board-report.ts", ["--post", "--issue=20"], { flag: true, event: undefined, posted: true, edition: false })), "no event");
});

test("#1574: board:report's `main` reads the words it is handed, not the process's", async () => {
  writeFileSync(join(project, ".agent-org", "decisions.json"), JSON.stringify({ "outside.board": true }));
  const calls: string[] = [];
  const done = await answeringPrograms(fakeGh(calls, { posted: true, edition: false }), () => inProcess(handedReportPost, { GH_TOKEN: "none", GITHUB_EVENT_NAME: "schedule" }, project));
  assert.match(done.stdout, /already on issue 20; nothing posted/, done.stderr);
});

test("#1574: board:document --discussion on a scheduled run with the flag on and the edition published writes nothing; every other case goes on to look for the summary", async () => {
  const skipped = await runCommand("board/board-document.ts", ["--discussion"], { flag: true, event: "schedule", posted: false, edition: true });
  assert.equal(skipped.status, 0, skipped.err);
  assert.match(skipped.out, /already published; nothing written/);
  assert.deepEqual(writes(skipped.calls), []);
  const cases: Record<string, CommandSwitches> = {
    "no edition yet": { flag: true, event: "schedule", posted: false, edition: false },
    "a dispatch": { flag: true, event: "workflow_dispatch", posted: false, edition: true },
    "flag off": { flag: false, event: "schedule", posted: false, edition: true },
  };
  for (const [name, run] of Object.entries(cases)) {
    await assertLooksForSummary(name, run);
  }
});

test("#1574: board-discussion --outside-on answers by its exit code, and a flag it does not know is the refusal the workflow reads as off", async () => {
  const on = await runCommand("board/board-discussion.ts", ["--outside-on"], { flag: true, event: undefined, posted: false, edition: false });
  assert.equal(on.status, 0);
  const off = await runCommand("board/board-discussion.ts", ["--outside-on"], { flag: false, event: undefined, posted: false, edition: false });
  assert.equal(off.status, 1);
  const unknown = await runCommand("board/board-discussion.ts", ["--no-such-flag"], { flag: true, event: undefined, posted: false, edition: false });
  assert.equal(unknown.status, 2, "an older tag's answer");
});
