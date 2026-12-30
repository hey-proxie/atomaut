// @ts-check
/** HEY-340: a source the project does not have is "not applicable" and no failure; a source that should have answered and did not fails the run */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { writeCompletion } from "../../lib/state-files/tick-completion.ts";
import { createLedger } from "../ledger/ledger.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { createReaders } from "../sources/readers.ts";
import { unreadGithub } from "../sources/requests-fixture.ts";
import { exitCodeOf, main } from "../watch-program.ts";
import { runWatch } from "./pass.ts";
import { HOST_SOURCES, RELEASES } from "./sources.ts";
import type { Answers, WatchOptions } from "./watch-exit.types.ts";

const REPO = "example/project";
const NOW = Date.parse("2026-12-23T12:00:00Z");
const scratch = mkdtempSync(join(tmpdir(), "messaging-watch-exit-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const notFound = () => Object.assign(new Error("Command failed"), { stderr: "gh: Not Found (HTTP 404)" });

/** A host's watch over `github`, with fleet files only when `fleetAgeMs` says how old they are. Each `tick` answers the exit code and the lines said. */
function watch(github: ReturnType<typeof githubWithoutTrunk>, { fleetAgeMs }: WatchOptions = {}) {
  const stateDirectory = mkdtempSync(join(scratch, "state-"));
  const fleetStatePath = join(stateDirectory, "fleet-watch-state.json");
  if (fleetAgeMs !== undefined) {
    writeFileSync(fleetStatePath, "{}\n");
    utimesSync(fleetStatePath, (NOW - fleetAgeMs) / 1000, (NOW - fleetAgeMs) / 1000);
  }
  const completionPath = join(stateDirectory, "work-tick-completion.json");
  writeCompletion(completionPath, { at: NOW - 60_000, exit: 0 });
  const readers = createReaders({
    github, repo: REPO, stateDir: stateDirectory, fleetStatePath, fleetDriftPath: join(stateDirectory, "fleet-drift-mirror.json"), completionPath, unit: "example-work-tick.service",
    systemctl: async () => `ActiveState=activating\nStateChangeTimestamp=@${NOW / 1000 - 1}\nInactiveEnterTimestamp=@${NOW / 1000 - 60}\n`,
  });
  const ledger = createLedger({ path: join(stateDirectory, "ledger.jsonl"), now: () => NOW });
  const tick = async () => {
    const said: string[] = [];
    const result = await runWatch({ milestonesPath: null, failureLogPath: null, github, provider: createFakeProvider(), ledger, now: () => NOW, repo: REPO, readers, summary: null, releaseRepos: [REPO], sources: [RELEASES, ...HOST_SOURCES], log: (line) => { said.push(line); } });
    return { code: exitCodeOf(result), said, failures: result.failures };
  };
  return { tick };
}

/** A repository with no `trunk.yml`. `repository` false is one the account cannot see; `releases` false is a releases list that cannot be read; `failedRuns` is how many runs failed. */
function githubWithoutTrunk({ repository = true, releases = true, failedRuns = 0 }: Answers = {}) {
  const runs = Array.from({ length: failedRuns }, (_, id) => ({ id: id + 1, name: "deploy", status: "completed", conclusion: "failure", updated_at: "2026-12-23T11:00:00Z" }));
  return {
    ...unreadGithub(),
    api: async (path: string): Promise<unknown> => {
      if (!repository || path.includes("actions/workflows/")) throw notFound();
      if (path.includes("/releases")) {
        if (!releases) throw new Error("HTTP 502: Bad Gateway");
        return [];
      }
      if (path.includes("/jobs")) return { jobs: [] };
      return { workflow_runs: runs };
    },
  };
}

test("no trunk workflow and no fleet exits 0, and each reason is said on the first run only", async () => {
  const host = watch(githubWithoutTrunk());

  const first = await host.tick();
  const second = await host.tick();

  assert.deepEqual([first.code, second.code], [0, 0]);
  assert.deepEqual(first.said.filter((line) => line.startsWith("not-applicable:")).map((line) => line.split(": not applicable", 1)[0]).toSorted((a, b) => (a < b ? -1 : Number(a > b))),
    ["not-applicable:incident:fleet-down", "not-applicable:incident:fleet-drift", "not-applicable:incident:trunk-red"]);
  assert.match(first.said.join("\n"), /example\/project has no workflow trunk\.yml/);
  assert.deepEqual(second.said, []);
});

test("a repository that cannot be read at all is not a missing workflow: exit 1", async () => {
  const { code, said } = await watch(githubWithoutTrunk({ repository: false })).tick();

  assert.equal(code, 1);
  assert.match(said.join("\n"), /cannot-ask incident:trunk-red/);
});

test("a releases list that cannot be read is exit 1", async () => {
  const { code, said } = await watch(githubWithoutTrunk({ releases: false })).tick();

  assert.equal(code, 1);
  assert.match(said.join("\n"), /cannot-ask release:example\/project/);
});

test("a fleet file that is there but stale is exit 1: the watcher stopped", async () => {
  const { code, said } = await watch(githubWithoutTrunk(), { fleetAgeMs: 24 * 3_600_000 }).tick();

  assert.equal(code, 1);
  assert.match(said.join("\n"), /cannot-ask incident:fleet-down/);
});

test("a backlog of CI annotations still being read is said and is not a failure", async () => {
  const { code, said } = await watch(githubWithoutTrunk({ failedRuns: 9 })).tick();

  assert.equal(code, 0);
  assert.match(said.join("\n"), /cannot-ask incident:ci-permission: .*3 failed run\(s\) have no annotations read yet/);
});

test("a send that fails is exit 1", () => {
  assert.equal(exitCodeOf({ decisions: [{ action: "failed" }], failures: [], unanswered: [] }), 1);
});

/** `main` over a project that declares a daily summary, on a ledger whose hour is already full. Each `tick` answers the exit code and the lines printed. */
function watchWithFullHour() {
  const root = mkdtempSync(join(scratch, "root-"));
  const home = mkdtempSync(join(scratch, "home-"));
  mkdirSync(join(root, ".agent-org"));
  const messaging = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/telegram-chairman", summary: {} };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ tracker: [{ key: "", repo: REPO }], messaging }));
  const ledger = createLedger({ path: defaultLedgerPath(home, {}), now: () => NOW });
  for (let sent = 0; sent < 12; sent += 1) ledger.append({ key: `release:${sent}`, status: "sent" });
  const github = { ...unreadGithub(), issuesLabelled: async () => [], issueComments: async () => [], mergedPullsSince: async () => [], redPulls: async () => [] };
  const tick = async () => {
    const out: string[] = [];
    const code = await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, github, providers: { telegram: async () => createFakeProvider() }, now: () => NOW, out: (line) => { out.push(line); }, err: () => {} });
    return { code, out };
  };
  return { tick };
}

test("HEY-463: a tick whose only decision is held-back prints no line and exits 0", async () => {
  const host = watchWithFullHour();

  const first = await host.tick();
  const second = await host.tick();

  assert.deepEqual(first.out, ["summary:2026-12-23: digested"], "CONTROL: the summary is due and the cap holds it");
  assert.deepEqual([second.code, second.out], [0, []]);
});
