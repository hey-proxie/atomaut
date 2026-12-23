// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker here is the fake code host, and the only `gh` is a stub on PATH for the process cases (the first-wave read, the CLI); nothing imported reaches the real one
/**
 * The fixture the wake drain tests share: a copy of the project whose roster marks the standing engineers drained, and the herdr and code-host fakes they are driven through.
 */
/**
 * #2324: the standing engineers are DRAINED, and a spawn is only made for a row that would pass the claim
 * (`ceo`, #1950 rulings b and d). Its own file, and not a block in `wake.test.ts`, for #2280's reason (and as
 * #2323's `wake-spare-teardown.test.ts` did): that file reaches `route`, which reaches `gh`, so the token-less
 * acceptance job refused it and verified nothing. Every fact read here -- herdr, GitHub (the fake code host's rows), the two ledgers -- is
 * injected, seeded or stubbed on PATH, so the row's Acceptance is a command the job can RUN.
 */
/**
 * Every reader resolves its project from `$ATOMAUT_HOST` at import, and without it the layout answers a11ign's live checkout, so the host file is set FIRST and the tool is imported AFTER it, dynamically.
 * `wake.ts` stops offering the standing three new rows, but an engineer that finishes a row and claims the next one itself keeps the history the design exists to drop, so `claimRow` refuses a drained role too.
 * The fact arrives as `drained`, what `activeDrain` returns, so the rule cannot disagree with the router about whether the drain is in force.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { startedPanes } from "../started-pane.ts";
export const FIXTURE_DIR = mkdtempSync(join(tmpdir(), "wake-drain-roster-"));
/**
 * A verdict that moves when a11ign merges is not a verdict about this tool (agent-org #77 and #79), so the project is a recorded copy in a temp directory, and no `git` the tool asks resolves to the repository this file sits in.
 * It is a repository tracking `packages/`, because `trackedTopLevelDirs` asks git in the project's checkout: a Region path is read as a path only when its first directory is tracked there, and otherwise the claim's Region lookup failed open and every "refused" test below spawned.
 * A spawn is refused before the claim when the engineer brief is not at its absolute path (#869), so the fixture writes a one-line brief.
 */
export const PROJECT = join(FIXTURE_DIR, "project");
cpSync(fileURLToPath(new URL("../fixtures/wake-drain/project", import.meta.url)), PROJECT, { recursive: true });
writeFileSync(join(PROJECT, ".agent-org/roles/engineer.md"), "# engineer brief (a fixture's one line)\n");
mkdirSync(join(PROJECT, "packages/agent-org/src"), { recursive: true });
writeFileSync(join(PROJECT, "packages/agent-org/src/wake.ts"), "");
for (const args of [["init", "--quiet"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "fixture"]]) {
  execFileSync("git", args, { cwd: PROJECT, env: sandboxGitEnv(), stdio: "pipe" });
}
/** The children the tool spawns inherit `ATOMAUT_HOST`, which is set from this file. */
export const HOST_FILE = join(FIXTURE_DIR, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: FIXTURE_DIR, binDir: join(FIXTURE_DIR, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(FIXTURE_DIR, "workers"), leads: join(FIXTURE_DIR, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

export const { homeProjectDeclaration } = await import("../../project-config.ts");
export const { copyToolAndProject, importClosure, toolFile } = await import("../copied-tool-fixture.ts");
const { deliver: settlingDeliver } = await import("../../wake/fyi-queue.ts");
export const { route, withSpareInstances, engineerEligibility, EXIT, DRAINED_SEEN } = await import("../../wake/exit-and-limits.ts");
export const { engineerRoles, spawnableRole } = await import("../../wake/pull-request-spawn-orders.ts");
export const { activeDrain, drainedRoles, drainInForce, cyclesReport, spawnClaimability, rowOfOrder, CLEAN_CYCLES_TARGET } = await import("../../wake/release-line-and-seats.ts");
export const { readSpareCycles, sparePathsFrom } = await import("../../wake/session-endings.ts");
export const { spareRoles } = await import("../../wake/merge-queue-wait.ts");
export const { drainReason } = await import("../../row-claim/runner-rule.ts");
export const { claimRow } = await import("../../row-claim.ts");
export const { REPO } = await import("../../project-identity.ts");
export const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
export const { fakeRow } = await import("../../plugins/fakes/code-host-rows.ts");
export const { fakePull } = await import("../../plugins/fakes/code-host-pulls.ts");
export const { substituteCodeHost, forgetActivation } = await import("../../plugins/active.ts");
/** #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay. */
const noSettle = () => {};
export const deliver: typeof settlingDeliver = (...[orders, agents, roster, deps]) => settlingDeliver(orders, agents, roster, { ...deps, sleep: noSettle });


export const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));
/**
 * The three standing engineers, drained in the fixture roster. A drained role is never spawned into, even when absent: an instance started under its address would be refused at the claim and sit holding the row.
 */
export const STANDING = ["worker-capture", "worker-judge", "worker-tooling"];
export const WAKE_ENTRY = fileURLToPath(new URL("../../wake.ts", import.meta.url));
export const ALL_IDLE = agents(Object.fromEntries(STANDING.map((r) => [r, "idle"])));

/**
 * The order the pool gets. The pool has no ceiling, so a row no standing role can take goes to a fresh instance named for the row, and the refusal `route` reports is what names the drain.
 */
export const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};
/** Nobody is running: every engineer role is absent from herdr's workspace list. */
export const NOBODY = agents({ ceo: "working", "product-manager": "working" });

export const SESSIONS_JSON = ".agent-org/roles/sessions.json";

/**
 * THE ROSTER AS IT WAS BEFORE #2505, AS A FIXTURE. The drain mechanism outlived its only user: #2505 retired the three
 * standing engineers, so a11ign's real file marks NO role `drain` and every test below that needs a drained role would have
 * nothing to drain. The fixture project's roster is that file as it stood at `90b65b787` -- the three standing engineers
 * `role: "engineer"`, `drain: true`, in file order, before the spare family -- so `engineerRoles`, `drainedRoles`,
 * `activeDrain` and the row-claim CLI are each driven through the READER of a file that marks them, not through a
 * literal list. That a11ign's own file marks none is a11ign's invariant (#3233), not this suite's.
 */
export const DRAINED_SESSIONS = join(PROJECT, SESSIONS_JSON);
/** The copy's roster, which the CLI reads, marks the standing three drained. */
export const DRAINED_SESSIONS_TEXT = readFileSync(DRAINED_SESSIONS, "utf8");
/**
 * What `engineerRoles` reads from the fixture: the standing three, as `wake` offered work to them. The spares are a family that grows, so the test names the five holding a process rather than reading them off this list.
 */
export const DRAINED_ROSTER = engineerRoles(DRAINED_SESSIONS);
/**
 * A ledger line carries `rows`, and only a clean line with exactly one row counts; a line without it is legacy. The ledger, not the roster, decides whether the drain is in force.
 */
export const CLEAN_CYCLE = JSON.stringify({ role: "worker-4", row: 2131, at: 1, rows: [2131], clean: true, why: "fixture" });
export const FAILED = JSON.stringify({ role: "worker-4", row: 2131, at: 2, rows: [2131], clean: false, why: "fixture" });

/**
 * A ledger file's text as `activeDrain`'s `read` -- cast once here, since a `readFileSync` overload set is not a lambda.
 * @param text the ledger's text, returned for any read
 */
export const reading = (text: string) => (() => text) as unknown as typeof readFileSync;

/**
 * The tick's own wiring for the drain: what `main` builds from the two files and hands `deliver`. Tests read `drained` from `sessions.json` rather than a literal list, so a deleted field fails them.
 * @param drained the roles the drain holds, as `activeDrain` returns them
 */
export function drainDeps(drained: string[]) {
  return { drained, ineligibleReason: engineerEligibility({ drained, lookup: () => [] }) };
}

/**
 * The fixture roster, except the `drain` field is gone.
 * @param dir the directory the edited roster is written into
 */
export function withoutDrainField(dir: string): string {
  const file = JSON.parse(DRAINED_SESSIONS_TEXT) as { live: { drain?: boolean }[] };
  for (const s of file.live) delete s.drain;
  const path = join(dir, "sessions-undrained.json");
  writeFileSync(path, JSON.stringify(file));
  return path;
}
/** A `herdr` that records every call and answers `workspace create` as the live org did on 2026-09-23. */
export function recordingHerdr() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (args: string[]) => {
    calls.push(args);
    return herdrAnswer(pane, args);
  };
  return { calls, run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

function herdrAnswer(pane: ReturnType<typeof startedPanes>, args: string[]): string {
  const answered = pane(args);
  if (answered !== null) return answered;
  if (args.join(" ").includes("workspace create")) {
    return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
  }
  return "{}";
}
