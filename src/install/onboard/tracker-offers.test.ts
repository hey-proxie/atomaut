import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { newTeam } from "../../../plugins/linear/stub.ts";
import { present } from "../../lib/present.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Asked } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { onboard } from "../onboard.ts";
import { newTrackerTeam, projectWithoutABoard, seedNewMachine, TRACKER_ROWS } from "./onboard-doctor-fixture.ts";
import { hostOf, options } from "./onboard-world-fixture.ts";
import { seedProfile } from "./onboard-world-fixture/example-plugin.ts";

after(standInForFile(gitWhileOnboarding));

/**
 * The tool's own checkout holds no release tag here, no copy of the tool has a mirror to name its origin, and the fixture's `.git` folders hold a config and no repository.
 * @param asked the program onboarding asked for
 * @param asked.file the program's name
 * @param asked.args its arguments
 */
function gitWhileOnboarding({ file, args }: Asked) {
  if (file !== "git") return undefined;
  if (args.includes("--is-inside-work-tree")) return { status: 128, stderr: "fatal: not a git repository\n" };
  if (args[0] === "tag") return { stdout: "" };
  if (args[0] === "rev-parse") return { stdout: "abc1234\n" };
  return args.includes("get-url") ? { status: 2, stderr: "error: No such remote 'origin'\n" } : undefined;
}

const EVERY_TRACKER_ROW_OK = TRACKER_ROWS.map((name) => [name, true, false]);
const OFFERS = [
  'Create the state "Planned" (unstarted) in Linear team ZZ? [yes]',
  'Create the label "Ticket mode" in Linear team ZZ? [yes]',
  'Create the epic "Dependency updates" in Linear team ZZ? [yes]',
];
const byFlags = (repository: string) => options({ repos: [`netbox=${repository}`], keychain: "agent-org-linear" });

test("HEY-8: onboarding at a terminal asks for each thing the new team lacks, default yes, and a yes leaves every tracker row ok", async () => {
  const run = newTrackerTeam({ confirm: true, over: { interactive: true, ask: async () => "" } });
  await onboard(byFlags(run.repo), run.deps);
  assert.deepEqual(run.offered, OFFERS);
  assert.deepEqual(run.tracker(), EVERY_TRACKER_ROW_OK);
  assert.equal(hostOf(run.home).tickets.dependencyEpic, "ZZ-1");
  assert.equal(hostOf(run.home).tickets.providers.tracker.ticketLabel, "Ticket mode");
  assert.ok(run.printed.includes('  ✓ created the state "Planned" (unstarted) in Linear team ZZ'), run.printed.join("\n"));
  assert.equal(run.rows.length, 2, "the rows are read again after what was made");
  assert.deepEqual(run.printed.filter((line) => line.includes("tracker states")), [], "and only the second reading is said");
  assert.deepEqual(run.startedOn, ["ZZ-1"], "the board is started once, on the host file that names what was made, so it is not restarted and probed while it comes up");
});

test("HEY-8: a declined offer makes nothing and leaves its row failing, with its fix", async () => {
  const run = newTrackerTeam({ confirm: false, over: { interactive: true, ask: async () => "" } });
  await onboard(byFlags(run.repo), run.deps);
  assert.deepEqual(run.offered, OFFERS);
  assert.deepEqual(run.world.mutations(), []);
  assert.deepEqual(run.tracker(), [["tracker states", false, false], ["ticket label", false, false], ["dependency epic", true, true]]);
  assert.ok(run.printed.some((line) => line.includes("run `atomaut doctor --fix`, which creates what is missing")), run.printed.join("\n"));
  assert.deepEqual(run.startedOn, [null]);
});

test("HEY-8: a stopped question asks nothing more, and onboarding still ends with its report", async () => {
  const run = newTrackerTeam({ confirm: "cancel", over: { interactive: true, ask: async () => "" } });
  mkdirSync(join(run.repo, ".git"), { recursive: true });
  await onboard(byFlags(run.repo), run.deps);
  assert.equal(run.offered.length, 1);
  assert.deepEqual(run.world.mutations(), []);
  assert.ok(run.printed.some((line) => line.startsWith("atomaut is not fully set up")), run.printed.join("\n"));
});

test("HEY-8: without a terminal or a profile nothing is created, since nobody consented", async () => {
  const run = newTrackerTeam({});
  await onboard(byFlags(run.repo), run.deps);
  assert.deepEqual([run.offered, run.world.mutations()], [[], []]);
});

test("HEY-8: a profile run creates what an empty team lacks without asking, and no doctor row is left failing", async () => {
  const run = newTrackerTeam({});
  seedNewMachine(run.home);
  seedProfile(run.home, run.repo);
  await onboard(options({ profile: "example-laptop" }), run.deps);
  assert.deepEqual(run.offered, []);
  assert.deepEqual(run.tracker(), EVERY_TRACKER_ROW_OK);
  assert.deepEqual(present(run.rows.at(-1), "the last doctor row of the run").filter(({ ok: passed }) => !passed), [], "doctor exits 0: no row fails");
});

test("HEY-8: a profile run on an empty team and an organisation with no project board reaches doctor exit 0 through onboarding alone", async () => {
  const github = projectWithoutABoard();
  const run = newTrackerTeam({ machine: github.machine });
  seedNewMachine(run.home);
  seedProfile(run.home, run.repo);
  const hostFile = join(run.home, ".atomaut", "host.json");
  const host = hostOf(run.home);
  host.tickets.providers.codeHost = { provider: "github", identity: { reviewer: { mode: "github-apps", slug: "example-reviewer", appId: "111", keyPath: join(run.home, "example-reviewer.pem") } } };
  writeFileSync(hostFile, JSON.stringify({ ...host, primary: "app", projects: [{ id: "app", checkout: run.repo }] }));
  await onboard(options({ profile: "example-laptop" }), run.deps);
  const [before, after] = [run.rows[0], present(run.rows.at(-1), "the last doctor row of the run")];
  assert.deepEqual(before.filter(({ name }) => name.startsWith("project board ")).map(({ name, ok: passed }) => [name, passed]), [["project board acme#7", false]]);
  assert.deepEqual(after.filter(({ name }) => name.startsWith("project board ") || name.startsWith("app ")).map(({ name, ok: passed }) => [name, passed]),
    [["project board acme#1", true], ["app reviewer on acme", true]], "the board is there under the number GitHub gave, read from the declaration as it now is");
  assert.deepEqual(github.boards, ["acme#1"]);
  assert.deepEqual(github.declaredBoard(), { owner: "acme", number: 1 });
  assert.deepEqual(after.filter(({ ok: passed }) => !passed), [], "doctor exits 0: no row fails");
});

test("HEY-8: a team that already has a Ticket mode label gets the setting written without a question", async () => {
  const team = { ...newTeam("ZZ"), labels: [{ name: "Ticket mode", isGroup: false }] };
  const run = newTrackerTeam({ team, confirm: false, over: { interactive: true, ask: async () => "" } });
  await onboard(byFlags(run.repo), run.deps);
  assert.equal(hostOf(run.home).tickets.providers.tracker.ticketLabel, "Ticket mode");
  assert.ok(run.offered.every((message) => !message.includes("label")), run.offered.join("\n"));
});

test("HEY-8: a creation Linear refuses is said with its reason, and onboarding goes on to the rest", async () => {
  const run = newTrackerTeam({ refuse: "workflowStateCreate" });
  seedProfile(run.home, run.repo);
  await onboard(options({ profile: "example-laptop" }), run.deps);
  assert.deepEqual(run.world.teams[0].labels.map(({ name }) => name), ["Ticket mode"]);
  assert.ok(run.printed.some((line) => line.includes("Could not repair tracker states")), run.printed.join("\n"));
});
