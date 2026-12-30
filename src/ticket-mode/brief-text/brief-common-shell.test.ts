import assert from "node:assert/strict";
import { test } from "node:test";

import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { FAKE_TRACKER_WRITING } from "../../plugins/fakes/tracker.ts";
import { briefText, planBriefText, publishBriefText, reviewBriefText, writerBriefText } from "../worker-files/worker-files.ts";
import { BARE_COMMANDS_LINE, BOTH_SHELLS_LINE, SEARCHES_LINE, STALLING_COMMANDS } from "./brief-common.ts";

const ticket = { key: "A11-1", title: "t", description: "d", url: "https://linear.app/x/issue/A11-1", branch: "a11-1", status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 1 } as Ticket;

test("A11-509: the shell line is one line, says commands are checked as bash, names the zsh-only forms, and reads file lists with xargs or a while-read loop", () => {
  assert.ok(!BOTH_SHELLS_LINE.includes("\n"), "one line");
  assert.match(BOTH_SHELLS_LINE, /^Claude Code checks each command as bash, and the shell that runs it may be zsh/);
  for (const form of ["`${(f)…}`", "`${=…}`", "`*(.)`", "`=(…)`"]) assert.ok(BOTH_SHELLS_LINE.includes(form), form);
  assert.ok(BOTH_SHELLS_LINE.includes("`xargs -d '\\n' cmd < file`"), "xargs, with the newline delimiter as the shell sees it");
  assert.ok(BOTH_SHELLS_LINE.includes("`while IFS= read -r f; do …; done < file`"));
  assert.match(BOTH_SHELLS_LINE, /never `mapfile`, which zsh lacks/);
});

test("A11-509: the stalling-commands section, and so the worker brief, carries the shell line", () => {
  assert.ok(STALLING_COMMANDS.includes(` ${BOTH_SHELLS_LINE}`), "it closes the stalling paragraph");
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { "agent-org": "/work/agent-org" }, worktreeCommand: "w", prOpenCommand: "pr:open" });
  assert.ok(work.includes(`## Commands that stall an unattended run\n\n`), "the section is there");
  assert.ok(work.includes(BOTH_SHELLS_LINE), "the worker brief says it");
});

test("HEY-143: every brief's section says heavy parallel commands are sized and run by the budget, and no brief names a unit's memory setting", () => {
  const line = "**Heavy parallel commands** (readings, browser pools, test matrices, builds, anything that starts many processes): run `atomaut budget` first and size the pool from its answer, never from a fixed number. Run the command as `atomaut budget run --name=<what it is> -- <command>`, which waits until the host can take it, gives it `$ATOMAUT_BUDGET_JOBS` and `$ATOMAUT_BUDGET_MEMORY`, and returns its share when it ends. Pass `--jobs` when you know it, start no more than `$ATOMAUT_BUDGET_JOBS` (the board cuts the jobs you declare to what the host's memory and free cores hold, and says the number it allows on stderr; pass `--min-jobs=<n>` for a command that needs at least that many), and leave `--memory` out unless you know it: the board learns what a command takes by its repository and words, whatever `--name` you give it. Pass `--single` for a command that runs one process at a time, such as `python3 -m unittest` or `pnpm install`: it then holds one core, and the others stay free for other runs. Pass `--wide` for a test suite that a script or a shell starts: it starts all its workers, and gets more cores as they come free (a test run you name on the command line does so by itself). A command that grows well past the memory it was given is stopped, with the reason on stderr; run it again without `--memory`, since the next try is given more. Between batches, ask again and resize. A long command that works through many independent items can grow when the host turns calm: run it with `atomaut budget run --elastic`, have it run `atomaut budget share --running=<items under way> --jobs=<items not finished, at least 1>` when an item ends, at most once every 5 seconds, and start items only while fewer than the number it last printed are under way, even where that is above `$ATOMAUT_BUDGET_JOBS`. Under memory pressure the board may freeze your run until the host is calm. That is not a failure: carry on when it thaws.";
  assert.ok(STALLING_COMMANDS.includes(`\n\n${line}\n\n`), "the section says it, and goes on to the searches line");
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { "agent-org": "/work/agent-org" }, worktreeCommand: "w", prOpenCommand: "pr:open" });
  assert.ok(work.includes(line), "the worker brief says it");
  assert.doesNotMatch(work, /MemoryMax|MemorySwapMax|systemd-run (?:-|--)/);
});

test("HEY-159: every brief's section tells a worker to search inside its own worktree, and the worker brief says it", () => {
  assert.ok(!SEARCHES_LINE.includes("\n"), "one line");
  assert.match(SEARCHES_LINE, /^\*\*Searches\*\*: search inside your own worktree, never the folder that holds the clones, the worktree root or your home\./);
  assert.ok(SEARCHES_LINE.includes("`results/`, `captures/`, `*.har`"));
  assert.ok(SEARCHES_LINE.includes("`atomaut budget run`"));
  assert.ok(SEARCHES_LINE.endsWith("The hook refuses a recursive search of those folders, the home folder's caches or a data folder at its top before it starts."));
  assert.ok(STALLING_COMMANDS.endsWith(`\n\n${SEARCHES_LINE}`));
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { "agent-org": "/work/agent-org" }, worktreeCommand: "w", prOpenCommand: "pr:open" });
  assert.ok(work.includes(SEARCHES_LINE), "the worker brief says it");
});

test("HEY-261: every brief's section says a server that outlives the session is the ticket's, started with atomaut process and never by hand", () => {
  const line = STALLING_COMMANDS.split("\n\n").find((each) => each.startsWith("**A server or other process that must outlive this session**"));
  assert.ok(line !== undefined && !line.includes("\n"), "one line");
  assert.ok(line.includes("`atomaut process start --name=<name> --limit=<30m|6h> [--port=<n>] [--health=<url>] -- <command>`, never with `nohup`, `&`, `setsid`, `systemd-run` or `run_in_background`"));
  for (const said of [/survives a restart of your session, a change of model and a restart of the board/, /`atomaut process log\|restart\|stop <name>`/, /The board stops it when the ticket ends or its limit passes/, /stopped after 4 tries and you are told/, /no reason to write `working`/]) assert.match(line, said);
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { "agent-org": "/work/agent-org" }, worktreeCommand: "w", prOpenCommand: "pr:open" });
  assert.ok(work.includes(line), "the worker brief says it");
});

test("HEY-326: the searches line, one line of the worker brief, keeps a search to the worktree or one repository's git commands, never the clones' folder or the home folder", () => {
  assert.ok(!SEARCHES_LINE.includes("\n"), "one line");
  for (const said of [/search inside your own worktree, never the folder that holds the clones, the worktree root or your home/, /use `git grep` or `git ls-files` in that one repository/, /stalls the host's disk, .*stop it and search a narrower folder/]) assert.match(SEARCHES_LINE, said);
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { "agent-org": "/work/agent-org" }, worktreeCommand: "w", prOpenCommand: "pr:open" });
  assert.ok(work.includes(SEARCHES_LINE), "the worker brief says it");
});

test("HEY-612: a worker's, a planner's, a writer's and a publish run's brief say the bare commands share 4 GiB, what exit code 137 means and how to start a larger one; a reviewer's does not", () => {
  assert.match(BARE_COMMANDS_LINE, /^\*\*Bare commands share 4 GiB\*\*: all the commands you and your subagents start without `atomaut budget run` share 4 GiB of memory, apart from your own\. Exit code 137 or `Killed` means one outgrew it: start such a command under `atomaut budget run --name=<what it is> --memory=<size, such as 8G> -- <command>`/);
  assert.match(BARE_COMMANDS_LINE, /A typecheck or typed lint of a whole program, or a check that runs both, can outgrow the 4 GiB: run it that way\.$/);
  const work = briefText({ ticket, folder: "/f", ticketDir: "/d", attachments: [], clones: { "agent-org": "/work/agent-org" }, worktreeCommand: "w", prOpenCommand: "pr:open" });
  const plan = planBriefText({ ticket, ticketDir: "/d", planDir: "/d/plan", attachments: [], clones: { a: "/a" }, run: "plan {key} into {dir}" });
  const publish = publishBriefText({ dir: "/d", prs: [], run: "r" });
  const writer = writerBriefText({ run: "write {request}", request: "a ticket", mode: "quick", placement: "auto", form: {}, clones: { a: "/a" }, dir: "/d", pickTeam: null, writing: FAKE_TRACKER_WRITING });
  const briefs = Object.entries({ work, plan, publish, writer });
  for (const [name, brief] of briefs) assert.ok(brief.includes(`\n\n${BARE_COMMANDS_LINE}`), name);
  assert.ok(!reviewBriefText({ ticket, folder: "/f", ticketDir: "/d", prs: [], resumed: true }).includes(BARE_COMMANDS_LINE));
});
