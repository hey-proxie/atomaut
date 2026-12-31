/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../outcomes/outcome-record.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { finish, respond } from "../queue/queue-transitions.ts";
import { spendSendBack } from "./fixtures/plan-and-ci-fixture.test.support.ts";
import { approvedRun } from "./fixtures/pull-and-reviewer-fixture.test.support.ts";
import { captureStderr, setup, startedRun } from "./fixtures/run-setup-fixture.test.support.ts";
import { source, ticket } from "./fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { PLANNER } from "./fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr } from "./fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { turnLine, writeTranscript } from "./fixtures/run-setup-fixture/transcript.test.support.ts";
import { planTracker } from "./fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import { herdrName, ticketDirectory, ticketFolder, worktreesIn } from "./pool.ts";

test("a tick starts as many as `max` allows, each in ticket mode's own herdr session, prompt first and the tool list last", async () => {
  const { pool, fakeHerdr, entry, settings } = setup({ max: 2 });
  await pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2", "NBF-3"].map((k) => entry(k).phase), ["running", "running", "queued"]);
  assert.ok(fakeHerdr.calls.every((commandArguments) => commandArguments[0] === "--session" && commandArguments[1] === "tickets"), "never the org's session");
  assert.ok(fakeHerdr.calls.some((commandArguments) => commandArguments.includes("start") && commandArguments.includes("t-nbf-1")), "herdr's agent name is the key in lower case, which herdr requires");
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start") && commandArguments.includes("t-nbf-1")), "the herdr start call for NBF-1");
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail[0], `Read ${ticketDirectory(settings, "NBF-1")}/brief.md and follow it.`);
  assert.deepEqual(tail.slice(-2), ["--disallowedTools", "AskUserQuestion"]);
  assert.ok(tail.includes("--dangerously-skip-permissions") && tail.includes("sonnet"));
  const folder = ticketFolder(settings, "NBF-1");
  const written = JSON.parse(readFileSync(join(folder, ".claude", "settings.local.json"), "utf8"));
  assert.equal(written.permissions.defaultMode, "bypassPermissions", "the settings sit in the ticket's folder, where the worker starts");
  assert.deepEqual(worktreesIn(folder), [], "no worktree is made for it: the worker chooses the repository");
  const nbf1BriefPath = join(ticketDirectory(settings, "NBF-1"), "brief.md");
  assert.ok(existsSync(nbf1BriefPath));
  const create = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("create") && commandArguments.includes("t-nbf-1")), "the herdr create call for NBF-1");
  assert.ok(create.includes("--cwd") && create.includes(folder), "the worker starts in the ticket's folder");
  for (const pair of ["ATOMAUT_TICKET=NBF-1", "ATOMAUT_TICKET_BRANCH=nbf-1", "ATOMAUT_TICKET_HOST=/work/.agent-org/host.json"]) {
    assert.ok(create.includes(pair), `its shell carries ${pair}, which ticket:worktree reads`);
  }
});

test("each run's brief carries the machine's notes, and its ticket dir a copy of the machine's refusals", async () => {
  const notes = join(temporaryDirectory("ticket-notes-"), "notes.md");
  writeFileSync(notes, "Start apps with `npm run dev:atomic`.\n");
  const deny = [{ pattern: String.raw`\bnpm\s+run\s+dev\b(?!:atomic)`, reason: "a fixed port collides with other workers" }];
  const { pool, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: { brief: notes, deny } });
  await pool.tick();
  const directory = ticketDirectory(settings, "NBF-1");
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /## On this machine\n\nStart apps with `npm run dev:atomic`\./);
  const denyPath = join(directory, "deny.json");
  assert.deepEqual(JSON.parse(readFileSync(denyPath, "utf8")), deny);
  const connectorsPath = join(directory, "connectors.json");
  assert.deepEqual(JSON.parse(readFileSync(connectorsPath, "utf8")), [], "a machine that names no connectors allows none");
  const protectedPathsPath = join(directory, "protected-paths.json");
  assert.deepEqual(JSON.parse(readFileSync(protectedPathsPath, "utf8")), [join(settings.binDir, "gh"), join(settings.binDir, "atomaut")]);
  assert.ok(readFileSync(join(directory, "search-roots.json"), "utf8").includes(JSON.stringify(settings.worktreeRoot)), "a worker is given the folders it may not search (HEY-482)");
});

test("a run's brief names the connectors the machine allows, and its ticket dir holds the copy the hook reads", async () => {
  const connectors = ["^mcp__claude_ai_Linear__(get|list|search|extract)_"];
  const { dir: directory } = await startedRun({ tickets: { connectors } });
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /## Connectors\n\nThis machine lets you call/);
  const connectorsFile = join(directory, "connectors.json");
  assert.deepEqual(JSON.parse(readFileSync(connectorsFile, "utf8")), connectors);
});

test("a ticket's parent joins its brief, quoted, with the parent's files in a folder of their own", async () => {
  const reads: string[] = [];
  const downloads: string[] = [];
  const tracker: TicketSource = {
    ...source,
    read: async (key) => {
      reads.push(key);
      return key === "NBF-100" ? { ...ticket(key), description: "Every app moves to error." } : null;
    },
    download: async (toDownload, directory) => {
      downloads.push(`${toDownload.key} ${directory}`);
      return [join(directory, `attachment-1-${toDownload.key}-0001-plan.md`)];
    },
  };
  const { pool, settings } = setup({ max: 3, keys: ["NBF-1", "NBF-2", "NBF-3"], tickets: {}, source: tracker, parents: { "NBF-1": "NBF-100", "NBF-2": "NBF-404" } });
  await pool.tick();
  const directory = ticketDirectory(settings, "NBF-1");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /## The parent ticket\n\nNBF-100: NBF-100\n/);
  assert.match(brief, /\n> Every app moves to error\.\n/);
  assert.ok(brief.includes(join(directory, "parent", "attachment-1-NBF-100-0001-plan.md")), "the parent's plan is named in the brief");
  assert.ok(brief.includes(join(directory, "attachment-1-NBF-1-0001-plan.md")), "and so is the ticket's own");
  assert.ok(downloads.includes(`NBF-100 ${join(directory, "parent")}`), "the parent's files land beside the ticket's, not over them");
  const nbf2BriefPath = join(ticketDirectory(settings, "NBF-2"), "brief.md");
  assert.equal(readFileSync(nbf2BriefPath, "utf8").includes("## The parent ticket"), false, "a parent the tracker has no ticket for adds nothing");
  assert.ok(reads.includes("NBF-404"), "a parent the tracker has no ticket for is still asked for");
  assert.ok(reads.every((key) => typeof key === "string"), "a run queued before tickets carried a parent asks for none");
});

test("a run is briefed from its ticket as the tracker has it now, on the branch it was queued with", async () => {
  const tracker: TicketSource = {
    ...source,
    read: async (key) => (key === "NBF-1" ? { ...ticket(key), title: "Edited title", description: "Edited after it was queued.", branch: "nbf-1-edited-title" } : null),
  };
  const { pool, settings, fakeHerdr } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: {}, source: tracker });
  await pool.tick();
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-1"), "brief.md"), "utf8");
  assert.match(brief, /^# NBF-1: Edited title\n/);
  assert.ok(brief.includes("Edited after it was queued."));
  assert.ok(brief.includes("`nbf-1`") && !brief.includes("nbf-1-edited-title"), "Linear renames the branch with the title; a retry's worktree is on the queued one");
  assert.ok(present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("create") && commandArguments.includes("ATOMAUT_TICKET=NBF-1")), "the herdr create call of the NBF-1 run").includes("ATOMAUT_TICKET_BRANCH=nbf-1"));
  const nbf2BriefPath = join(ticketDirectory(settings, "NBF-2"), "brief.md");
  assert.match(readFileSync(nbf2BriefPath, "utf8"), /^# NBF-2: NBF-2\n/, "a ticket the tracker no longer has is briefed as queued");
});

test("the machine's plugins are enabled in each worker's settings file", async () => {
  const { pool, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: { plugins: ["nbl-ui@applied-ai"] } });
  await pool.tick();
  const localSettingsPath = join(ticketFolder(settings, "NBF-1"), ".claude", "settings.local.json");
  const written = JSON.parse(readFileSync(localSettingsPath, "utf8"));
  assert.deepEqual(written.enabledPlugins, { "nbl-ui@applied-ai": true });
});

test("a notes file that cannot be read fails the run, naming the setting", async () => {
  const { pool, entry } = setup({ max: 1, keys: ["NBF-1"], tickets: { brief: "/nowhere/notes.md" } });
  await pool.tick();
  const outcome = entry("NBF-1").outcome;
  assert.equal(outcome?.kind, "crashed");
  assert.match(outcome?.kind === "crashed" ? outcome.reason : "", /tickets\.brief names \/nowhere\/notes\.md/);
});

test("a run ends on its outcome file once the agent is idle; idle before it ever worked is not an end", async () => {
  const { pool, status, entry, settings, root } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "idle with no outcome and never seen working: the prompt may not be taken yet");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/1" }] }));
  mkdirSync(join(root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), turnLine("m1", 50, { input_tokens: 3, output_tokens: 4 }));
  await pool.tick();
  assert.deepEqual(entry("NBF-1").tokens, { input: 3, output: 4 });
  assert.deepEqual(entry("NBF-1").outcome, { kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/1" }] });
  assert.deepEqual([entry("NBF-1").workspace, entry("NBF-1").pane], [undefined, undefined], "its workspace was closed");
  assert.equal(entry("NBF-1").session, "session-t-nbf-1", "the session it ran in is kept, for a review run to resume");
});

test("a run resumed for round 2 in the same session records each round's own tokens, and no turn in both (A11-430)", async () => {
  const clock = { at: 100 };
  const { pool, status, entry, settings, root, store, fakeHerdr } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, now: () => clock.at });
  await pool.tick();
  status.set(herdrName("NBF-1"), "idle");
  const directory = ticketDirectory(settings, "NBF-1");
  const file = writeTranscript(root, "session-t-nbf-1", [turnLine("m1", 150, { input_tokens: 10, output_tokens: 1 }), turnLine("m1", 160, { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 })]);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/1" }] }));
  clock.at = 1000;
  await pool.tick();
  assert.deepEqual(entry("NBF-1").outcomeRun?.rounds.map(({ tokens }) => tokens?.["claude-sonnet-5-5"]), [{ input: 10, output: 7, cacheRead: 5, cacheWrite5m: 0, cacheWrite1h: 0 }]);
  store.set(respond(store.get(), "NBF-1", { now: 1100 }));
  clock.at = 1200;
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "round 2 resumed the same session");
  fakeHerdr.extra.push({ workspace_id: entry("NBF-1").workspace ?? "", label: "round-2", name: null, session: "session-t-nbf-1", status: "idle" });
  writeFileSync(file, `${[turnLine("m1", 160, { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 }), turnLine("m2", 1500, { input_tokens: 2, output_tokens: 3 })].join("\n")}\n`);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  clock.at = 2000;
  await pool.tick();
  const records = readOutcomes(outcomesPath(settings.stateDir));
  assert.equal(records.length, 2, "one line per round's end");
  const [record] = latestOutcomes(records);
  assert.deepEqual(record?.rounds.map(({ outcome, tokens }) => [outcome, tokens?.["claude-sonnet-5-5"]?.input, tokens?.["claude-sonnet-5-5"]?.output]), [["draft-pr", 10, 7], ["reviewed", 2, 3]]);
  assert.deepEqual(record?.tokens["claude-sonnet-5-5"], { input: 12, output: 10, cacheRead: 5, cacheWrite5m: 0, cacheWrite1h: 0 }, "the run's tokens are its rounds' own, m1 once");
  assert.deepEqual([record?.run, record?.model, record?.effort, record?.final], ["NBF-1@100", "sonnet", "high", "reviewed"]);
  assert.deepEqual(entry("NBF-1").tokens, { input: 17, output: 10 }, "Properties show the run's tokens, each turn once");
});

test("a finished round whose transcript has one cut line writes its record, counts the line and warns (HEY-562)", async () => {
  const clock = { at: 100 };
  const { pool, status, settings, root } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, now: () => clock.at });
  await pool.tick();
  status.set(herdrName("NBF-1"), "idle");
  const file = writeTranscript(root, "session-t-nbf-1", [turnLine("m1", 50, { input_tokens: 3, output_tokens: 4 }), "{\"type\":\"assistant\",\"message\":\"cut", turnLine("m2", 60, { input_tokens: 1, output_tokens: 1 })]);
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/1" }] }));
  clock.at = 1000;
  const written = await captureStderr(() => pool.tick());
  const said = written.join("");
  const [record] = readOutcomes(outcomesPath(settings.stateDir));
  assert.deepEqual([record?.rounds[0]?.skippedLines, record?.lowerBound, record?.tokens["claude-sonnet-5-5"]?.input], [1, true, 4]);
  assert.ok(said.includes(`NBF-1: 1 line(s) of the transcript ${file} are not JSON and were skipped, the first at line 2; its total is a lower bound level=warn`), said);
});

test("a run whose transcript cannot be read reports it on the run and writes no outcome record (A11-430)", async () => {
  const { pool, status, entry, settings, store } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "which design?", escalation: "reserved" }));
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "finished");
  const unread = (store.get().runLog?.["NBF-1"] ?? []).filter((event) => event.kind === "outcome-unread");
  assert.equal(unread.length, 1, "the board reports the error on the run");
  assert.match(unread[0]?.kind === "outcome-unread" ? unread[0].reason : "", /transcript/);
  assert.deepEqual(readOutcomes(outcomesPath(settings.stateDir)), [], "no record with zero tokens");
  assert.equal(entry("NBF-1").tokens, undefined, "its tokens are unknown, not 0");
  assert.ok(entry("NBF-1").outcomeRun?.rounds[0]?.unread !== undefined, "the round is kept, marked unread, so a later round counts only its own turns");
});

test("an approved run starts a review run that resumes the worker's own session, told it was approved, with the machine's review notes", async () => {
  const notes = join(temporaryDirectory("ticket-review-notes-"), "review.md");
  writeFileSync(notes, "Wait for the github-actions[bot] comment that starts \"Claude finished\".\n");
  const { tail, dir: directory, entry } = await approvedRun({ tickets: { review: notes } });
  assert.equal(entry("NBF-1").phase, "running");
  assert.equal(tail[0], `A person reviewed this ticket's pull requests and approved them. Read ${directory}/brief.md and follow it.`);
  assert.deepEqual(tail.slice(tail.indexOf("--resume"), tail.indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /review round for NBF-1/);
  assert.match(brief, /You wrote these pull requests earlier in this conversation\./);
  assert.ok(brief.includes(approvedPr.url));
  assert.match(brief, /## How this machine reviews\n\nWait for the github-actions\[bot\] comment/);
  assert.ok(existsSync(join(directory, "review-run")), "the hook's mark that this run may mark its pull requests ready");
});

test("A11-86: with tickets.prReview named, a worker's and a review run's folder carry the skill for the gate, and a run without it carries none", async () => {
  const skill = "a11ign:clean-code-review";
  const { pool, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: { prReview: skill } });
  await pool.tick();
  const directory = ticketDirectory(settings, "NBF-1");
  assert.equal(readFileSync(join(directory, "pr-review.json"), "utf8"), `"${skill}"\n`, "the gate's copy of the setting");
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /call the Skill tool with `a11ign:clean-code-review`/);
  const plain = await approvedRun();
  assert.equal(existsSync(join(plain.dir, "pr-review.json")), false, "POSITIVE CONTROL: with no setting, no copy");
  const named = await approvedRun({ tickets: { prReview: skill } });
  assert.equal(readFileSync(join(named.dir, "pr-review.json"), "utf8"), `"${skill}"\n`, "a review run is gated too, since it pushes its fixes");
});

test("A11-86: a planning run pushes nothing, so it is given no copy of the setting even when one is named", async () => {
  const { pool, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: { ...PLANNER, prReview: "a11ign:clean-code-review" }, source: planTracker().tracker, planFirst: ["NBF-1"] });
  await pool.tick();
  const prReviewPath = join(ticketDirectory(settings, "NBF-1"), "pr-review.json");
  assert.equal(existsSync(prReviewPath), false);
});

test("A11-86: a run starts with its earlier pre-PR review log cleared, since a new session has not reviewed what it commits", async () => {
  const { pool, status, store, settings } = setup({ max: 1, keys: ["NBF-1"], tickets: { prReview: "a11ign:clean-code-review" } });
  await pool.tick();
  const directory = ticketDirectory(settings, "NBF-1");
  writeFileSync(join(directory, "pr-review-log"), "review\n");
  status.set(herdrName("NBF-1"), "idle");
  const crashedFinish = finish(store.get(), "NBF-1", { outcome: { kind: "crashed", reason: "x" }, now: 300 });
  store.set(retry(crashedFinish, "NBF-1", { now: 301 }));
  status.delete(herdrName("NBF-1"));
  await pool.tick();
  assert.equal(existsSync(join(directory, "pr-review-log")), false, "the next run's log starts empty");
  assert.ok(existsSync(join(directory, "pr-review.json")), "and the setting is still given to it");
});

test("a review run whose worker's session is gone starts a fresh worker, told to read the pull requests first", async () => {
  const { tail, dir: directory } = await approvedRun({ transcript: false });
  assert.equal(tail.includes("--resume"), false);
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /Another worker wrote these pull requests/);
});

test("a review run ends Ready to merge with the pull requests the person approved, and the next run of the ticket loses the review mark", async () => {
  const { pool, status, entry, dir: directory, store } = await approvedRun();
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await pool.tick();
  assert.deepEqual(entry("NBF-1").outcome, { kind: "reviewed", prs: [approvedPr] });
  assert.equal(runStatus(entry("NBF-1")), "awaiting-review", "reviewed says the round ended: no watch has read the pull requests yet");
  const crashedFinish = finish(store.get(), "NBF-1", { outcome: { kind: "crashed", reason: "x" }, now: 300 });
  store.set(retry(crashedFinish, "NBF-1", { now: 301 }));
  status.delete(herdrName("NBF-1"));
  const plain = { ...entry("NBF-1"), review: undefined };
  store.set({ ...store.get(), entries: [plain] });
  await pool.tick();
  assert.equal(existsSync(join(directory, "review-run")), false, "a run that is not a review run may not mark pull requests ready");
});

test("a reviewed outcome from a run that was not a review run hands the run back once its one send-back is spent", async () => {
  const { pool, status, entry, settings } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  spendSendBack(ticketDirectory(settings, "NBF-1"));
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await pool.tick();
  assert.equal(entry("NBF-1").outcome?.kind, "needs-human");
});
