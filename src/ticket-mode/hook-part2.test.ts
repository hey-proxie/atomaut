/**
 * Split out of `src/ticket-mode/hook.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import {
  MAX_STOP_REFUSALS, main, protectedFiles, resolveWritePath, stopVerdict, toolVerdict,
  writerGrants,
} from "./hook.ts";
import {
  FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, OPENED_FILE, PROTECTED_FILE, QUESTION_FILE,
  READY_FILE,
} from "./worker-files.ts";
import { lineForm } from "./blocker-findings-check.ts";
import { outcomeWritten } from "./pool-outcome.ts";
import { CREATED_FILE } from "./writer.ts";

import {
  ATTACH, CREATE, FAKE_READS, GRANTED, HOME_BIN, LIVE_SHELL, PLANNED, PLAN_WITH, PROTECTED,
  PULL_A, PULL_B, UPLOAD, bash, commandWrites, planningRun, toolWrites, transcriptIn,
  writeOutcomeAgain, writeWorkingOutcome,
} from "./hook.test.support.ts";

test("A11-358: a drafts-off run marks its own pull requests ready, and a drafts-on run still may not", () => {
  const toolchain60 = "https://github.com/a11ign/toolchain/pull/60";
  const onReady = (command: string, opened: readonly string[] = []) => toolVerdict("Bash", { command }, { ready: true, opened }).code;
  assert.equal(bash("gh pr ready"), 2, "POSITIVE CONTROL: a drafts-on run is refused it, with no argument too");
  assert.equal(onReady("gh pr ready"), 0, "the pull request of the run's branch, with no argument");
  assert.equal(onReady("gh pr ready && echo marked"), 0, "no argument, followed by another command");
  assert.equal(onReady(`gh pr ready ${toolchain60}`, [toolchain60]), 0, "a pull request the run opened, by the URL its creating command printed");
  assert.equal(onReady(`gh pr ready ${toolchain60}`), 2, "a URL the run did not open");
  assert.equal(onReady(`gh pr ready ${toolchain60}1`, [toolchain60]), 2, "a URL that only starts with one it opened");
  const refused: readonly (readonly [string, string])[] = [
    ["gh pr ready 60", "a number names a pull request in the repository the shell is in, which the hook cannot tie to the run"],
    ["gh pr ready some-branch", "a branch name too"],
    ["gh pr ready --undo", "turning one back into a draft is never the run's"],
    [`gh pr ready ${toolchain60} --undo`, "nor an opened one"],
  ];
  for (const [command, why] of refused) assert.equal(onReady(command, [toolchain60]), 2, why);
  assert.equal(toolVerdict("Bash", { command: `gh pr ready ${toolchain60}` }, { opened: [toolchain60] }).code, 2, "a drafts-on run is refused a pull request it opened: the mark decides, not the record");
  assert.match(toolVerdict("Bash", { command: "gh pr ready 60" }, { ready: true }).say[0], /no argument, or with the URL of a pull request this run opened/);
});

test("A11-358: the hook records the pull request a creating command printed, once, and no worker writes the record", () => {
  const dir = tmpDir("ticket-opened-");
  const created = (command: string, stdout: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout } }), ["post-tool-use", dir]);
  const recorded = () => (existsSync(join(dir, OPENED_FILE)) ? readFileSync(join(dir, OPENED_FILE), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  assert.deepEqual(created("gh pr create --title t --body b", "Creating pull request for x into main in a11ign/toolchain\n\nhttps://github.com/a11ign/toolchain/pull/60\n"), { code: 0, say: [] });
  assert.deepEqual(recorded(), [{ repo: "a11ign/toolchain", url: "https://github.com/a11ign/toolchain/pull/60" }]);
  created("gh pr create --title t --body b", "https://github.com/a11ign/toolchain/pull/60\n");
  assert.equal(recorded().length, 1, "the same address is not written twice");
  created("pr:open create --title t --body-file b.md", "https://github.com/a11ign/lab/pull/159\n");
  assert.deepEqual(recorded().map(({ repo }) => repo), ["a11ign/toolchain", "a11ign/lab"], "the tool's own create is recorded too");
  created("grep -rn 'gh pr create' docs/", "docs/a.md:3: https://github.com/a11ign/toolchain/pull/70\n");
  created("cd ../lab && gh pr create --title t", "https://github.com/a11ign/lab/pull/160\n");
  assert.deepEqual(recorded().map(({ url }) => url).slice(-1), ["https://github.com/a11ign/lab/pull/160"], "a creating command after a cd is recorded; one that only names it in an argument is not");
  assert.equal(recorded().length, 3);
  writeFileSync(join(dir, OPENED_FILE), recorded().slice(0, 2).map((pull) => `${JSON.stringify(pull)}\n`).join(""));
  created("gh pr view 60", "https://github.com/a11ign/toolchain/pull/61\n");
  created("echo https://github.com/a11ign/toolchain/pull/62", "https://github.com/a11ign/toolchain/pull/62\n");
  assert.equal(recorded().length, 2, "a command that does not create one records nothing, whatever it prints");
  assert.equal(main(JSON.stringify({ tool_name: "Read", tool_input: {}, tool_response: "https://github.com/a11ign/toolchain/pull/63" }), ["post-tool-use", dir]).code, 0);
  assert.equal(recorded().length, 2, "and a tool other than Bash records nothing");
  assert.equal(toolVerdict("Write", { file_path: `/state/tickets/NBF-1/${OPENED_FILE}`, content: "{}" }).code, 2, "no worker writes the record with a file tool");
  assert.equal(bash(`echo '{}' >> /state/tickets/NBF-1/${OPENED_FILE}`), 2, "no worker writes the record with a command");
  const blocked = tmpDir("ticket-opened-").concat("/missing");
  const refused = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr create" }, tool_response: { stdout: "https://github.com/a11ign/lab/pull/9\n" } }), ["post-tool-use", blocked]);
  assert.equal(refused.code, 2, "a record that cannot be written is said out loud");
  assert.match(refused.say[0], /https:\/\/github.com\/a11ign\/lab\/pull\/9 was opened, but opened-pulls.jsonl cannot be written/);
});

test("A11-358: a drafts-off run marks the pull request it opened ready by its URL, from the record the hook made", () => {
  const dir = tmpDir("ticket-opened-");
  const url = "https://github.com/a11ign/toolchain/pull/60";
  writeFileSync(join(dir, READY_FILE), "\n");
  const ready = (command: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), ["pre-tool-use", dir]).code;
  assert.equal(ready(`gh pr ready ${url}`), 2, "before it opened one, the URL is none of its own");
  main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr create --title t" }, tool_response: { stdout: `${url}\n` } }), ["post-tool-use", dir]);
  assert.equal(ready(`gh pr ready ${url}`), 0, "after the record, it is");
  assert.equal(ready("gh pr ready"), 0, "and the pull request of its branch with no argument");
  rmSync(join(dir, READY_FILE));
  assert.equal(ready(`gh pr ready ${url}`), 2, "without the mark the record lifts nothing");
});

test("A11-80: a working outcome lets one stop through while background work runs; a later stop on the same file is refused until it is written again, at most twice", () => {
  const dir = tmpDir("ticket-hook-working-");
  const outcome = join(dir, "outcome.json");
  const transcriptPath = transcriptIn(dir, LIVE_SHELL);
  const stop = () => stopVerdict(dir, { transcriptPath });
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the Ansible roll is still running; a Monitor wakes me" }));
  utimesSync(outcome, 1000, 1000);
  assert.equal(stop().code, 0, "the stop hook accepts working: the worker ends its turn while its own work runs");
  const woken = stop();
  assert.equal(woken.code, 2, "its background work woke it, and it stopped on the same working outcome");
  assert.match(woken.say[0], /still says working from before your background work woke you/);
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the second play is still running" }));
  utimesSync(outcome, 2000, 2000);
  assert.equal(stop().code, 0, "working written again, while more of its work runs, lets the stop through");
  writeFileSync(outcome, JSON.stringify({ kind: "needs-human", reason: "the roll failed on host 3", escalation: "access" }));
  utimesSync(outcome, 2000, 2000);
  assert.equal(stop().code, 0, "a final outcome lets every stop through, whatever its time");
  assert.equal(stop().code, 0);
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "r" }));
  utimesSync(outcome, 3000, 3000);
  assert.deepEqual(Array.from({ length: MAX_STOP_REFUSALS + 2 }, () => stop().code), [0, 2, 2, 0], "bounded by the same count as a missing outcome");
});

test("A11-85: `working` with no live background work is refused with the exact sentence, the count rises, and the stamp is not written", () => {
  const dir = tmpDir("ticket-hook-nothing-");
  writeWorkingOutcome(dir, "the fleet patch runs detached");
  const transcriptPath = transcriptIn(dir, "");
  const first = stopVerdict(dir, { transcriptPath });
  assert.equal(first.code, 2, "POSITIVE: nothing running is refused");
  assert.match(first.say[0], /nothing is running that will wake you; wait in the foreground or arm a Monitor on the process \(its PID or its log\)/);
  assert.equal(existsSync(join(dir, "working-stop")), false, "the stamp is not written");
  assert.equal(readFileSync(join(dir, "stop-refusals"), "utf8").trim(), "1", "the count rises");
  assert.equal(stopVerdict(dir, { transcriptPath }).code, 2, "the second is refused too");
  const third = stopVerdict(dir, { transcriptPath });
  assert.equal(third.code, 0, "the bound: the third stop is allowed");
  assert.match(third.say[0], /2 stops in a row on the same working outcome/, "and the count is said");
});

test("A11-85: `working` with a live background shell or Monitor is accepted and stamped; a Monitor its TaskStop ended is not live", () => {
  const dir = tmpDir("ticket-hook-live-");
  const outcome = writeWorkingOutcome(dir, "the roll runs under a Monitor");
  const monitor = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "m1", name: "Monitor", input: { command: "until false; do sleep 5; done" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "m1", content: "Monitor started (task bk1caggue, expires in 30m)." }] } }),
  ].join("\n");
  const accepted = stopVerdict(dir, { transcriptPath: transcriptIn(dir, monitor) });
  assert.deepEqual(accepted, { code: 0, say: [] }, "POSITIVE: a live Monitor lets it through, silently");
  assert.equal(readFileSync(join(dir, "working-stop"), "utf8"), "1000000", "and the stamp is written with the file's time, in ms");
  const stopped = `${monitor}\n${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "k1", name: "TaskStop", input: { task_id: "bk1caggue" } }] } })}`;
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the roll is done, the Monitor stopped" }));
  utimesSync(outcome, 2000, 2000);
  assert.equal(stopVerdict(dir, { transcriptPath: transcriptIn(dir, stopped) }).code, 2, "CONTROL: a Monitor its TaskStop ended wakes nothing, so the stop is refused");
});

test("HEY-93: working with a live background agent is accepted", () => {
  const dir = tmpDir("ticket-hook-agent-");
  const outcome = writeWorkingOutcome(dir, "the review subagent is still running");
  const agent = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "a1", name: "Agent", input: { description: "Review the diff", prompt: "p" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a1", content: [{ type: "text", text: "Async agent launched successfully.\nagentId: a73566d90b192c058 (internal ID)" }] }] } }),
  ].join("\n");
  assert.deepEqual(stopVerdict(dir, { transcriptPath: transcriptIn(dir, agent) }), { code: 0, say: [] }, "POSITIVE: a live agent lets it through, silently");
  assert.equal(readFileSync(join(dir, "working-stop"), "utf8"), "1000000", "and the stamp is written with the file's time, in ms");
  const finished = `${agent}\n${JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>a73566d90b192c058</task-id>\n<status>completed</status>\n</task-notification>" })}`;
  utimesSync(outcome, 2000, 2000);
  const refused = stopVerdict(dir, { transcriptPath: transcriptIn(dir, finished) });
  assert.equal(refused.code, 2, "CONTROL: a finished agent wakes nothing");
  assert.match(refused.say[0], /nothing is running that will wake you; .*\(a background shell, a Monitor or a background agent\) is running/);
});

test("HEY-148: working with a live background Workflow is accepted, and refused once its notification ends it", () => {
  const dir = tmpDir("ticket-hook-workflow-");
  const outcome = writeWorkingOutcome(dir, "the workflow is still running");
  const workflow = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "w1", name: "Workflow", input: { script: "export const meta = {}" } }] } }),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w1", content: [{ type: "text", text: "Workflow launched in background. Task ID: wf1abc\nYou will be notified when it completes." }] }] } }),
  ].join("\n");
  assert.deepEqual(stopVerdict(dir, { transcriptPath: transcriptIn(dir, workflow) }), { code: 0, say: [] }, "POSITIVE: a live Workflow lets it through, silently");
  const finished = `${workflow}\n${JSON.stringify({ type: "queue-operation", operation: "enqueue", content: "<task-notification>\n<task-id>wf1abc</task-id>\n<status>completed</status>\n</task-notification>" })}`;
  utimesSync(outcome, 2000, 2000);
  const refused = stopVerdict(dir, { transcriptPath: transcriptIn(dir, finished) });
  assert.equal(refused.code, 2, "CONTROL: a finished Workflow wakes nothing");
  assert.match(refused.say[0], /nothing is running that will wake you/);
});

test("A11-245: a `working` that declares what it waits on stops with no background work running, because the board wakes the worker; a second stop on the same file is refused, and an undeclared one still is", () => {
  const dir = tmpDir("ticket-hook-declared-");
  const outcome = join(dir, "outcome.json");
  const transcriptPath = transcriptIn(dir, "");
  const stop = () => stopVerdict(dir, { transcriptPath });
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the capture runs on the fleet", waitingOn: [{ fleetJob: "fj-1" }] }));
  utimesSync(outcome, 1000, 1000);
  assert.deepEqual(stop(), { code: 0, say: [] }, "POSITIVE: a declared wait stops with an empty transcript, silently");
  assert.equal(readFileSync(join(dir, "working-stop"), "utf8"), "1000000", "and the stamp is written with the file's time");
  const woken = stop();
  assert.equal(woken.code, 2, "the board woke the worker and it stopped on the same file");
  assert.match(woken.say[0], /still says working from before the board woke you for the wait it declares/);
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "r", waitingOn: "the capture shell" }));
  utimesSync(outcome, 2000, 2000);
  const undeclared = stop();
  assert.equal(undeclared.code, 2, "CONTROL: a string waitingOn is the worker's own work, and with none running it is refused as before");
  assert.match(undeclared.say[0], /nothing is running that will wake you; .*declare what you wait on in waitingOn/);
  assert.match(undeclared.say[0], /a fleet lease with `\{ "fleetLease": "<holder or label>" \}`, or a free fleet with `\{ "fleet": "free" \}`\)/, "the hook names both lease items");
  const bad = tmpDir("ticket-hook-declared-bad-");
  writeFileSync(join(bad, "outcome.json"), JSON.stringify({ kind: "working", reason: "r", waitingOn: [{ fleetJob: "bad id" }] }));
  assert.match(stopVerdict(bad, { transcriptPath: transcriptIn(bad, LIVE_SHELL) }).say[0], /working waitingOn\[0\] fleetJob needs a job ID/, "a declaration that does not parse is refused by name, whatever runs");
});

test("A11-85: a transcript that cannot be read lets `working` through, out loud, and the board's stall check is the backstop", () => {
  const dir = tmpDir("ticket-hook-unreadable-");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const missing = stopVerdict(dir, { transcriptPath: join(dir, "no-such-transcript.jsonl") });
  assert.equal(missing.code, 0, "allowed");
  assert.match(missing.say[0], /ticket:hook: could not read the transcript \(.*no-such-transcript\.jsonl: .*\), so working is ALLOWED\./, "said out loud");
  const unnamedDir = tmpDir("ticket-hook-unnamed-");
  writeFileSync(join(unnamedDir, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const named = stopVerdict(unnamedDir);
  assert.equal(named.code, 0);
  assert.match(named.say[0], /could not read the transcript \(the Stop payload names no transcript_path\), so working is ALLOWED\./, "no transcript named at all is the same");
});

test("A11-85: the stop payload's transcript_path is what the hook reads, through main", () => {
  const dir = tmpDir("ticket-hook-payload-");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  const transcript = transcriptIn(dir, LIVE_SHELL);
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", transcript_path: transcript }), ["stop", dir]).code, 0, "POSITIVE: the payload's transcript shows live work");
  const elsewhere = tmpDir("ticket-hook-payload-elsewhere-");
  writeFileSync(join(elsewhere, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", transcript_path: join(dir, "elsewhere.jsonl") }), ["stop", elsewhere]).code, 0, "unreadable: allowed out loud");
  const nothing = tmpDir("ticket-hook-payload-nothing-");
  writeFileSync(join(nothing, "outcome.json"), JSON.stringify({ kind: "working", reason: "r" }));
  writeFileSync(join(nothing, "transcript.jsonl"), "");
  assert.equal(main(JSON.stringify({ hook_event_name: "Stop", transcript_path: join(nothing, "transcript.jsonl") }), ["stop", nothing]).code, 2, "an empty transcript: nothing will wake it");
});

test("A11-84 POSITIVE: a file tool may not write the host's gh wrapper or launcher, and a command may not write them either", () => {
  assert.equal(toolWrites(`${HOME_BIN}/gh`), 2, "a Write to the wrapper");
  assert.equal(toolWrites(`${HOME_BIN}/gh`, "Edit"), 2, "an Edit to the wrapper");
  assert.equal(toolWrites(`${HOME_BIN}/atomaut`, "MultiEdit"), 2, "a MultiEdit to the launcher");
  for (const written of [
    `cp /tmp/gh ${HOME_BIN}/gh`, `cat x > ${HOME_BIN}/gh`, `echo x >> ~/.local/bin/atomaut`, `mv new $HOME/.local/bin/gh`,
    `sed -i 's/a/b/' ${HOME_BIN}/gh`, "rm -f ~/.local/bin/gh", `chmod 755 ${HOME_BIN}/gh`, `dd if=x of=${HOME_BIN}/gh`,
    "pnpm run host:install", "pnpm run host:check --install", "node src/host-units.ts --install --allow-no-apps",
  ]) {
    assert.equal(commandWrites(written), 2, written);
  }
});

test("A11-84 CONTROL: a read of the wrapper, another program in the bin directory and the host's read-only checks are allowed", () => {
  assert.equal(toolWrites(`${HOME_BIN}/herdr`), 0, "an unrelated program in the bin directory");
  assert.equal(toolWrites(`${HOME_BIN}/gh-real`), 0, "`gh-real` is not `gh`");
  for (const read of [`cat ${HOME_BIN}/gh`, "grep -n APP_ROLES ~/.local/bin/gh", `ls -l ${HOME_BIN}`, `cp ${HOME_BIN}/gh-real /tmp/x`,
    "pnpm run host:check", "pnpm run host:check --json"]) {
    assert.equal(commandWrites(read), 0, read);
  }
});

test("A11-84: a write to the host's program is refused with the file named and whose it is", () => {
  const hit = toolVerdict("Write", { file_path: `${HOME_BIN}/gh` }, { hostPrograms: PROTECTED });
  assert.match(hit.say.join("\n"), /is the host's program, which a worker may not write/);
  assert.ok(hit.say.join("\n").includes(`${HOME_BIN}/gh`), "the refusal names the file");
  const command = toolVerdict("Bash", { command: `cp /tmp/gh ${HOME_BIN}/gh` }, { hostPrograms: PROTECTED });
  assert.ok(command.say.join("\n").includes(`${HOME_BIN}/gh, ${HOME_BIN}/atomaut are the host's programs, which a worker may not write`), command.say.join("\n"));
  assert.equal(toolVerdict("Bash", { command: "npm test" }).code, 0, "with no protected list, nothing is protected");
  assert.equal(toolVerdict("Bash", { command: "pnpm run host:install" }).code, 2, "but the install commands are refused regardless");
});

test("A11-84: a write tool's path is resolved as the disk resolves it, so a link into the bin directory is the same file", () => {
  assert.equal(resolveWritePath("/some/where/link/gh", () => HOME_BIN), `${HOME_BIN}/gh`, "a symbolic link in the directory is followed");
  assert.equal(resolveWritePath("~/x/../gh-real", (dir) => dir), join(homedir(), "gh-real"), "`~` is expanded and `..` is resolved");
});

test("A11-84: the pool's protected-paths file is read beside the outcome file, and one that is missing or unreadable falls back to the default bin directory, out loud", () => {
  const dir = tmpDir("hook-protected-paths-");
  const missing = protectedFiles(dir);
  assert.deepEqual(missing.paths, PROTECTED, "no copy: the default bin directory's programs are protected");
  assert.match(missing.note ?? "", /is missing, so the default bin directory's programs are protected/);
  writeFileSync(join(dir, PROTECTED_FILE), JSON.stringify(PROTECTED));
  assert.deepEqual(protectedFiles(dir), { paths: PROTECTED }, "POSITIVE: the copy names the two programs, with no note");
  writeFileSync(join(dir, PROTECTED_FILE), "{ not json");
  assert.deepEqual(protectedFiles(dir).paths, PROTECTED, "an unreadable copy does not leave the programs open");
  assert.match(protectedFiles(dir).note ?? "", /could not read/);
  writeFileSync(join(dir, PROTECTED_FILE), JSON.stringify([1, 2]));
  assert.match(protectedFiles(dir).note ?? "", /is not a list of paths/, "a copy that is not a list of paths is the same case");
  writeFileSync(join(dir, PROTECTED_FILE), "{ not json");
  const payload = JSON.stringify({ tool_name: "Write", tool_input: { file_path: `${HOME_BIN}/gh` } });
  const verdict = main(payload, ["pre-tool-use", dir]);
  assert.equal(verdict.code, 2, "end to end: an unreadable copy still refuses the write to the wrapper");
  assert.match(verdict.say.join("\n"), /could not read .*so the default bin directory's programs are protected/, "and says why it fell back");
});

test("A11-84 CONTROL: a read that names the wrapper, or a host command as an argument, is allowed: only a command that writes the file is refused", () => {
  for (const read of [`grep -n install ${HOME_BIN}/gh`, `ls -ln ${HOME_BIN}/gh`, `cp ${HOME_BIN}/gh /tmp/x`, "grep -n \"host:install\" AGENTS.md", "grep -rn hostUnitsInstall src/"]) {
    assert.equal(commandWrites(read), 0, read);
  }
});

test("A11-84: the protected list is resolved as a write is, so a write through a symbolic link into the bin directory is refused", () => {
  const dir = tmpDir("hook-symlink-");
  const real = join(dir, "real");
  const link = join(dir, "link");
  mkdirSync(real);
  symlinkSync(real, link);
  writeFileSync(join(dir, PROTECTED_FILE), JSON.stringify([join(link, "gh")]));
  const throughRealDir = JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(real, "gh") } });
  assert.equal(main(throughRealDir, ["pre-tool-use", dir]).code, 2, "the real directory's file is the protected one");
  const throughLink = JSON.stringify({ tool_name: "Write", tool_input: { file_path: join(link, "gh") } });
  assert.equal(main(throughLink, ["pre-tool-use", dir]).code, 2, "and the same file named through the link is refused too");
});

test("A11-94: a new-ticket run may read the tracker through the allowed connectors, and may create nothing, whatever its connectors allow", () => {
  const writer = (tool: string) => toolVerdict(tool, {}, { writer: true, connectors: [FAKE_READS[0], /^mcp__fake__create_ticket$/] }).code;
  assert.equal(writer("mcp__fake__get_ticket"), 0, "POSITIVE CONTROL: a read the connectors allow");
  assert.equal(writer("mcp__fake__list_tickets"), 0);
  assert.equal(writer("mcp__fake__create_ticket"), 2, "a create the connectors name is still refused: the name is a read");
  assert.equal(writer("mcp__fake__save_comment"), 2);
  assert.equal(writer("mcp__plugin_slack_slack__slack_send_message"), 2, "a connector the machine does not allow");
  assert.equal(toolVerdict("mcp__fake__get_ticket", {}, { connectors: FAKE_READS }).code, 0, "a worker keeps its reads as before");
});

test("A11-94: the new-ticket mark is the board's to write, and a new-ticket run reads its own mark through the hook", () => {
  const dir = tmpDir("ticket-hook-writer-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", dir]).code;
  writeFileSync(join(dir, "connectors.json"), `${JSON.stringify(FAKE_READS.map((pattern) => pattern.source))}\n`);
  assert.equal(call("mcp__fake__create_ticket"), 2, "no mark: a worker's connectors are as before, and this one is not named");
  assert.equal(call("mcp__fake__get_ticket"), 0, "no mark: a worker reads as before");
  writeFileSync(join(dir, "writer-run"), "{}\n");
  assert.equal(call("mcp__fake__get_ticket"), 0);
  assert.equal(call("mcp__fake__create_ticket"), 2);
  assert.equal(call("Write", { file_path: join(dir, "writer-run") }), 2, "a worker may not write the mark");
  assert.equal(bash(`echo '{}' > ${dir}/writer-run`), 2);
});

test("A11-135: a build worker is refused every filing tool by name, and the refusal names New ticket, even where its connectors allow the whole server", () => {
  for (const tool of [CREATE, UPLOAD, ATTACH, "mcp__fake__attach_file"]) {
    const verdict = toolVerdict(tool, {}, { connectors: [/^mcp__fake__/] });
    assert.equal(verdict.code, 2, tool);
    assert.match(verdict.say[0], /workers file no tickets.*use New ticket on the board/, tool);
  }
  assert.equal(toolVerdict("mcp__fake__save_comment", {}, { connectors: [/^mcp__fake__/] }).code, 0, "a comment is still a worker's to write");
});

test("A11-135: a new-ticket run may create a ticket with no id and no blocks, and attach a plan only to a ticket it created", () => {
  const verdict = (tool: string, input: Record<string, unknown>, over: Partial<typeof GRANTED> = {}) => toolVerdict(tool, input, { ...GRANTED, ...over }).code;
  assert.equal(verdict(CREATE, { title: "x", team: "A11", parentId: "A11-12", relatedTo: ["A11-9"], blockedBy: ["A11-8"] }), 0, "POSITIVE CONTROL: a creation with its relations to the new ticket");
  assert.equal(verdict(UPLOAD, { ticket: "A11-140", filename: "0001-plan-x.md" }), 0);
  assert.equal(verdict(ATTACH, { ticket: "A11-140", assetUrl: "https://files.example.invalid/x", title: "A11-140-0001-plan-x.md" }), 0);
  assert.match(toolVerdict(CREATE, { id: "A11-9", title: "x" }, GRANTED).say[0], /updates an existing ticket/, "an id is an update");
  assert.equal(verdict(CREATE, { id: "7d1c5e2a-0000-4000-8000-000000000001", title: "x" }), 2, "a UUID id is an update too");
  assert.match(toolVerdict(CREATE, { title: "x", blocks: ["A11-3"] }, GRANTED).say[0], /writes a relation on another ticket/);
  assert.equal(verdict(UPLOAD, { ticket: "A11-3", filename: "x.md" }), 2, "an attachment to a ticket this run did not create");
  assert.equal(verdict(CREATE, { title: "x" }, { created: Array.from({ length: 24 }, (_, i) => `A11-${i + 1}`) }), 0, "the twenty-fifth creation is allowed");
  assert.equal(verdict(CREATE, { title: "x" }, { created: Array.from({ length: 25 }, (_, i) => `A11-${i + 1}`) }), 2, "a twenty-sixth creation");
  assert.equal(verdict(CREATE, { title: "x" }, { created: null }), 2, "a record that cannot be read refuses a creation");
  assert.equal(verdict(UPLOAD, { ticket: "A11-140" }, { created: null }), 2, "and an attachment");
  assert.equal(toolVerdict("mcp__fake__save_comment", {}, GRANTED).code, 2, "every other write stays refused");
  assert.equal(toolVerdict("mcp__fake__delete_ticket", { id: "x" }, GRANTED).code, 2);
  assert.equal(verdict("mcp__fake__attach_file", { ticket: "A11-140" }), 2, "the plain attachment creator is not granted");
  assert.equal(verdict("mcp__fake__create_ticket", { title: "x" }, { grants: [UPLOAD] }), 2, "a tool the mark does not grant");
});

test("A11-135: the mark grants only the filing tools it names that the hook knows", () => {
  const dir = tmpDir("ticket-hook-grant-");
  writeFileSync(join(dir, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE, "mcp__fake__delete_ticket", ATTACH] }));
  assert.deepEqual(writerGrants(dir), [CREATE, ATTACH]);
  assert.deepEqual(writerGrants(tmpDir("ticket-hook-grant-none-")), [], "no mark, no grant");
  assert.deepEqual(writerGrants(dir, () => "{not json"), [], "a mark it cannot read grants nothing");
});

test("A11-135: each creation is recorded as its result returns, by the hook alone, and a result with no key is refused out loud", () => {
  const dir = tmpDir("ticket-hook-record-");
  writeFileSync(join(dir, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE] }));
  const found = [{ type: "text", text: JSON.stringify({ ticket: { key: "A11-140", title: "x" } }) }];
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: found }), ["post-tool-use", dir]).code, 0);
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: { key: "A11-141" } }), ["post-tool-use", dir]).code, 0);
  assert.equal(readFileSync(join(dir, CREATED_FILE), "utf8"), '{"identifier":"A11-140"}\n{"identifier":"A11-141"}\n');
  const unkeyed = main(JSON.stringify({ tool_name: CREATE, tool_response: "Created the issue." }), ["post-tool-use", dir]);
  assert.equal(unkeyed.code, 2);
  assert.match(unkeyed.say[0], /not in the result, so it is not recorded/);
  assert.equal(main(JSON.stringify({ tool_name: "Bash", tool_response: "" }), ["post-tool-use", dir]).code, 0, "another call is not a creation");
  const worker = tmpDir("ticket-hook-record-worker-");
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: found }), ["post-tool-use", worker]).code, 0);
  assert.equal(existsSync(join(worker, CREATED_FILE)), false, "a run that is not a new-ticket run records nothing");
});

test("A11-135: the record counts a run's creations, fails closed when it cannot be read, and is the board's own file", () => {
  const dir = tmpDir("ticket-hook-count-");
  writeFileSync(join(dir, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE, UPLOAD, ATTACH] }));
  writeFileSync(join(dir, CREATED_FILE), `${Array.from({ length: 25 }, (_, i) => `{"identifier":"A11-${i + 1}"}`).join("\n")}\n`);
  const pre = (tool_name: string, tool_input: Record<string, unknown>) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", dir]).code;
  assert.equal(pre(CREATE, { title: "x" }), 2, "the twenty-sixth creation");
  assert.equal(pre(UPLOAD, { ticket: "A11-25", filename: "x.md" }), 0, "an attachment to the twenty-fifth");
  assert.equal(pre(UPLOAD, { ticket: "A11-26", filename: "x.md" }), 2, "an attachment to a ticket past the record");
  assert.equal(pre("Write", { file_path: join(dir, CREATED_FILE) }), 2, "a worker may not write the record");
  assert.equal(pre("Bash", { command: `echo '{}' >> ${dir}/${CREATED_FILE}` }), 2, "nor append to it");
  writeFileSync(join(dir, CREATED_FILE), "garbage\n");
  assert.equal(pre(UPLOAD, { ticket: "A11-10", filename: "x.md" }), 2, "a record that cannot be read refuses the attachment");
});

test("A11-207: a planned stop whose plan misses a blocker pull request is refused once, naming it and the line form, and the next stop is allowed whatever the plan says", () => {
  const { dir, planDir } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A, PULL_B] }], { "A11-191": { "plan.md": PLAN_WITH(PULL_B) } });
  const refused = stopVerdict(dir);
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  for (const part of [PULL_A, "A11-191", planDir("A11-191"), lineForm([PULL_A]), "the one automatic retry", `write ${join(dir, "outcome.json")} again as the last thing you do`]) {
    assert.ok(said.includes(part), `the refusal says ${part}`);
  }
  assert.equal(said.includes(`- ${PULL_B}: <`), false, "it asks only for what is missing");
  const mark = JSON.parse(readFileSync(join(dir, FINDINGS_RETRIED_FILE), "utf8")) as { at: number; missing: Record<string, string[]> };
  assert.deepEqual(mark.missing, { "A11-191": [PULL_A] });
  assert.equal(typeof mark.at, "number");
  assert.equal(existsSync(join(dir, "stop-refusals")), false, "the retry does not use the outcome refusal count");
  assert.equal(outcomeWritten(dir), false, "the refused outcome is stale, so the board does not settle the plan while the planner fixes it");
  writeFileSync(join(planDir("A11-191"), "plan.md"), PLAN_WITH(PULL_A, PULL_B));
  writeOutcomeAgain(dir);
  assert.equal(outcomeWritten(dir), true, "the outcome the planner writes again is the board's to read");
  assert.equal(stopVerdict(dir).code, 0, "a plan that now names both is allowed");
});

test("A11-207: a second miss is allowed through, for the board's check to send to a person, and the mark is the only thing that bounds the retry", () => {
  const { dir } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  assert.equal(stopVerdict(dir).code, 2, "the first miss is asked for");
  writeOutcomeAgain(dir);
  assert.deepEqual(Array.from({ length: 3 }, () => stopVerdict(dir).code), [0, 0, 0], "the plan still misses it and every later stop is allowed");
});

test("A11-207: a plan that names every pull request, or a brief that listed none, is never retried, and a blocker with no pull request needs no line", () => {
  const named = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH(PULL_A) } });
  assert.equal(stopVerdict(named.dir).code, 0);
  assert.equal(existsSync(join(named.dir, FINDINGS_RETRIED_FILE)), false, "no mark when nothing was missing");
  const none = planningRun(PLANNED, [{ key: "A11-191", urls: [] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  assert.equal(stopVerdict(none.dir).code, 0, "a ticket whose blockers have no pull request on the list: a plan with no section passes");
  assert.equal(existsSync(join(none.dir, FINDINGS_RETRIED_FILE)), false);
});

test("A11-207: only a planned outcome with a list is retried: a needs-human outcome, a run with no list and a plan folder with a question or no plan are not", () => {
  const asked = planningRun({ kind: "needs-human", reason: "which?", escalation: "reserved" }, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  assert.equal(stopVerdict(asked.dir).code, 0, "a needs-human outcome");
  const unlisted = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  rmSync(join(unlisted.dir, FINDINGS_GIVEN_FILE));
  assert.equal(stopVerdict(unlisted.dir).code, 0, "a run with no findings-given list (a worker's run, or a board older than this)");
  const question = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { [QUESTION_FILE]: "**Escalation:** reserved\n\nwhich?" } });
  assert.equal(stopVerdict(question.dir).code, 0, "a ticket that wrote a question");
  const empty = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], {});
  assert.equal(stopVerdict(empty.dir).code, 0, "a plan folder with no plan is the board's refusal, not a findings one");
  assert.equal(existsSync(join(empty.dir, FINDINGS_RETRIED_FILE)), false);
});

test("A11-207: the plan is read as the board reads it: any plain markdown file of the folder counts, and a file that is not markdown does not", () => {
  const split = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "a.md": PLAN_WITH(), "b.md": `## What the blockers found\n\n- ${PULL_A}: yes.\n` } });
  assert.equal(stopVerdict(split.dir).code, 0, "the section may be in any one file");
  const text = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "a.md": PLAN_WITH(), "notes.txt": PLAN_WITH(PULL_A) } });
  assert.equal(stopVerdict(text.dir).code, 2, "a .txt file is not a plan file");
});

test("A11-207: a batch is checked ticket by ticket, and the retry names only the tickets that missed", () => {
  const { dir } = planningRun(PLANNED, [{ key: "A11-1", urls: [PULL_A] }, { key: "A11-2", urls: [PULL_B] }, { key: "A11-3", urls: [] }],
    { "A11-1": { "plan.md": PLAN_WITH(PULL_A) }, "A11-2": { "plan.md": PLAN_WITH() }, "A11-3": { "plan.md": PLAN_WITH() } });
  const refused = stopVerdict(dir);
  assert.equal(refused.code, 2);
  assert.ok(refused.say.join("\n").includes("A11-2") && !refused.say.join("\n").includes("A11-1 "), "only A11-2 is named");
  assert.deepEqual((JSON.parse(readFileSync(join(dir, FINDINGS_RETRIED_FILE), "utf8")) as { missing: object }).missing, { "A11-2": [PULL_B] });
});

test("A11-207: a list or a plan the hook cannot read lets the stop through out loud, and the board's check decides", () => {
  const garbled = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  writeFileSync(join(garbled.dir, FINDINGS_GIVEN_FILE), "{not json");
  const lenient = stopVerdict(garbled.dir);
  assert.equal(lenient.code, 0);
  assert.match(lenient.say.join("\n"), /is not a list of tickets, so the plan was not checked and the stop is ALLOWED/);
  const unreadable = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  const failing = stopVerdict(unreadable.dir, { read: (path) => { if (path.endsWith("plan.md")) throw new Error("EIO"); return readFileSync(path, "utf8"); } });
  assert.equal(failing.code, 0);
  assert.match(failing.say.join("\n"), /could not check the plan against .*findings-given\.json \(EIO\), so the stop is ALLOWED/);
  assert.equal(existsSync(join(unreadable.dir, FINDINGS_RETRIED_FILE)), false, "no retry was spent on a plan the hook could not read");
});

test("A11-207: the retry does not reset or use the outcome refusal count, so an outcome fix and the findings retry each keep their own", () => {
  const { dir, planDir } = planningRun(PLANNED, [{ key: "A11-191", urls: [PULL_A] }], { "A11-191": { "plan.md": PLAN_WITH() } });
  writeFileSync(join(dir, "stop-refusals"), "1");
  assert.equal(stopVerdict(dir).code, 2, "the findings retry");
  assert.equal(readFileSync(join(dir, "stop-refusals"), "utf8"), "1", "the count stays where the outcome problem left it");
  writeFileSync(join(planDir("A11-191"), "plan.md"), PLAN_WITH(PULL_A));
  writeOutcomeAgain(dir);
  assert.equal(stopVerdict(dir).code, 0);
  assert.equal(readFileSync(join(dir, "stop-refusals"), "utf8"), "0", "an outcome that passes resets it, as before");
});

test("A11-207: no worker may write the list its plan is checked against or the mark of its retry, by a command or a file tool", () => {
  for (const name of [FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE]) {
    assert.equal(bash(`echo '[]' > /state/tickets/A11-1/${name}`), 2, name);
    assert.equal(bash(`rm /state/tickets/A11-1/${name}`), 2, `rm ${name}`);
    assert.equal(toolVerdict("Write", { file_path: `/state/tickets/A11-1/${name}`, content: "[]" }).code, 2, `Write ${name}`);
    assert.equal(toolVerdict("Edit", { file_path: `/state/tickets/A11-1/${name}` }).code, 2, `Edit ${name}`);
  }
});
