/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { test } from "node:test";
import { byName, dependencies, HOST_WITH_PROJECT, TERMINAL, execOf, ghFake, GH_LISTING, HOST } from "./fake-machine-fixture.ts";
import { diagnose } from "./diagnose.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import type { AskedGhCall } from "./code-host-section.types.ts";
import { loadEnabled } from "../../plugins/loader.ts";

test("A11-144: a code host that names stack false is not asked for the gh stack extension", async () => {
  const withoutStack = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { providers: { codeHost: { provider: "github", stack: false } } } });
  const checks = byName(await diagnose(dependencies({ readFile: () => withoutStack })));
  assert.equal(Object.keys(checks).some((name) => name === "gh stack" || name === "stacked pull requests"), false);
  assert.equal(checks["code host (github)"].ok, true);
});

/** The place of a host whose tool is installed under /opt, as the host file's reader hands it over. */
const PLACE = { binDir: "/home/me/.local/bin", tool: "/opt/agent-org", checkout: "/home/me/project", stateEntry: (name: string) => `/home/me/state/${name}` };

test("doctor hands the code host plugin the host's place, and its wrapper rows are in the code host's section", async () => {
  const wrapperPath = "/home/me/.local/bin/gh";
  const checks = await diagnose(dependencies({ readFile: (path) => { if (path === wrapperPath) throw new Error(`ENOENT: ${path}`); return path.endsWith("plugins/github/wrapper/gh") ? readFileSync(path, "utf8") : HOST_WITH_PROJECT; },
    hostPlace: async () => ({ kind: "place", place: PLACE }) }));
  const wrapper = checks.find((check) => check.name === "gh wrapper");
  assert.equal(wrapper?.ok, false);
  assert.equal(wrapper?.detail, `there is no gh wrapper at ${wrapperPath}`, "the plugin asked for the place's bin directory");
  assert.match(wrapper?.fix ?? "", /atomaut host:install/);
  assert.equal(wrapper?.section?.startsWith("code host: github"), true, "the row is under the plugin's header, and no longer a machine row of its own");
  assert.equal(checks.find((check) => check.name === "wrapper roles")?.ok, true, "no role is declared as an App, and no wrapper is installed");
});

test("doctor passes the gh wrapper check as not applicable on a host that declares no project, and does not ask for the place", async () => {
  let isAsked = false;
  const checks = byName(await diagnose(dependencies({ hostPlace: async () => { isAsked = true; return { kind: "unreadable", reason: "field `primary` REFUSED: it is missing" }; } })));
  assert.equal(checks["gh wrapper"].ok, true);
  assert.match(checks["gh wrapper"].detail, /not applicable: host.json declares no project/);
  assert.equal(isAsked, false);
});

test("doctor does not skip the gh wrapper check on a host file that is not accepted, and says the host file is wrong", async () => {
  for (const unaccepted of ["{}", "not json"]) await assertPlaceStillAsked(unaccepted);
});

async function assertPlaceStillAsked(unaccepted: string): Promise<void> {
  let isAsked = false;
  const checks = byName(await diagnose(dependencies({ readFile: () => unaccepted, hostPlace: async () => { isAsked = true; return { kind: "unreadable", reason: "x" }; } })));
  assert.equal(checks["host file"].ok, false, unaccepted);
  assert.equal(isAsked, true, `${unaccepted}: the place is still asked`);
}

test("doctor says a gh wrapper is not a pass when reading the host's place throws, and still prints the rest of the report", async () => {
  const checks = await diagnose(dependencies({ readFile: () => HOST_WITH_PROJECT, hostPlace: async () => { throw new Error("field `primary` REFUSED: it is missing\nsecond line"); } }));
  const row = byName(checks)["gh wrapper"];
  assert.deepEqual([row.ok, row.detail], [false, "cannot be checked: field `primary` REFUSED: it is missing"]);
  assert.ok(checks.some((check) => check.name === "pairing"), "the report goes on");
});

test("doctor says a gh wrapper it could not check is not a pass", async () => {
  const checks = byName(await diagnose(dependencies({ readFile: () => HOST_WITH_PROJECT, hostPlace: async () => ({ kind: "unreadable", reason: "ENOENT: host.json" }) })));
  assert.equal(checks["gh wrapper"].ok, false);
  assert.equal(checks["gh wrapper"].detail, "cannot be checked: ENOENT: host.json");
});

const WORKERS_HOST = JSON.stringify({ gh: { workers: "/home/agent/workers" }, clones: { netbox: "/src/netbox" }, tickets: { providers: { tracker: { provider: "linear", key: { keychain: "agent-org-linear" } }, exposure: { provider: "local", port: 4800, uiPort: 4801, terminal: TERMINAL } } } });
const GITHUB_ORIGIN = "git@github.com:a11ign/nbl-ui-netbox.git";

test("A11-160: the code host plugin's rows, the wrapper's and then the stacking's, are in the code host's section, before the code host's row that summarises them", async () => {
  const checks = await diagnose(dependencies({ readFile: () => WORKERS_HOST, exec: execOf({ origin: GITHUB_ORIGIN }) }));
  const names = checks.map(({ name }) => name);
  assert.deepEqual(names.filter((name) => ["gh wrapper", "gh stack", "stacked pull requests", "code host (github)", "herdr"].includes(name)), ["herdr", "gh wrapper", "gh stack", "stacked pull requests", "code host (github)"]);
  const row = byName(checks);
  assert.deepEqual([row["gh stack"].ok, row["gh stack"].detail], [true, "github/gh-stack v0.2.1 (for GH_CONFIG_DIR=/home/agent/workers/gh)"], "the row is the plugin's, with the words it had");
  assert.deepEqual([row["stacked pull requests"].ok, row["stacked pull requests"].detail], [true, "available for a11ign/nbl-ui-netbox"]);
  assert.equal(names.filter((name) => name === "gh stack").length, 1, "once, not again among the plugins' standalone rows");
  assert.equal(row["code host (github)"].ok, true);
  assert.equal(row["code host (github)"].detail, "from aliases (gh), and its checks pass");
});

test("A11-160: a host file the reader refuses still shows the code host's rows, as doctor always did, for the account it names, and builds no other plugin; its own row says why", async () => {
  const refusedText = JSON.stringify({ gh: { workers: "/home/agent/workers" }, tickets: {} });
  const built: string[] = [];
  const spying = fakeAgentOrgPlugins({ load: async (providers, catalog, options) => { built.push(...(options.blocks ?? ["every block"])); return (await fakeAgentOrgPlugins().load(providers, catalog, options)); } });
  const refused = await diagnose(dependencies({ readFile: () => refusedText, agentOrgPlugins: spying }));
  const row = byName(refused);
  assert.equal(row["gh stack"].ok, true, "the row is shown though the file is refused");
  assert.match(row["gh stack"].detail, /^github\/gh-stack v0\.2\.1 \(for GH_CONFIG_DIR=/);
  assert.deepEqual(built, ["codeHost"], "only the code host is built: the tracker's key is not read for a file that does not read");
  assert.equal(refused.find(({ name }) => name === "host file")?.ok, false, "the failing row is the host file's, which says why");
  const unknownHost = byName(await diagnose(dependencies({ readFile: () => JSON.stringify({ gh: { workers: "/home/agent/workers" }, clones: { netbox: "/src/netbox" }, tickets: { providers: { codeHost: { provider: "gitlab" } } } }) })));
  assert.match(unknownHost["gh stack"].detail, /\(for this machine's gh account\)$/, "a file whose providers are refused names no account, as the raw reading never did");
  const unreadable = byName(await diagnose(dependencies({ readFile: () => { throw new Error("ENOENT"); } })));
  assert.equal(unreadable["gh stack"].ok, true, "and for a host file that is not there");
  assert.equal(unreadable["host file"].ok, false);
});

test("A11-160: a failing plugin row fails the code host's row, which says what the plugin found and its fix", async () => {
  const missingExec = execOf({ gh: ghFake("gh dash  dlvhdr/gh-dash  v4.0.0\n") });
  const missing = byName(await diagnose(dependencies({ readFile: () => WORKERS_HOST, exec: missingExec })));
  const host = missing["code host (github)"];
  assert.deepEqual([missing["gh stack"].ok, missing["gh stack"].fix], [false, "GH_CONFIG_DIR=/home/agent/workers/gh gh extension install github/gh-stack, or run `atomaut onboard`"]);
  assert.equal(host.ok, false);
  assert.match(host.detail, /`gh stack` is not installed, so a worker cannot link a stacked pull request/);
  assert.equal(host.fix, missing["gh stack"].fix);
});

test("A11-160: the plugin's rows come from the host's clones and the workers' account: a clone's GitHub remote is asked about stacks, as the workers' gh account", async () => {
  const asked: AskedGhCall[] = [];
  const exec: DoctorDependencies["exec"] = (file, arguments_, options) => {
    if (file === "gh") asked.push({ args: arguments_, env: options?.env });
    return execOf({ origin: GITHUB_ORIGIN })(file, arguments_, options);
  };
  await diagnose(dependencies({ readFile: () => WORKERS_HOST, exec }));
  const said = asked.map(({ args }) => args.join(" "));
  assert.deepEqual(said.slice(0, 3), ["extension list", "auth token", "api repos/a11ign/nbl-ui-netbox/stacks"]);
  assert.equal(said.length, 4);
  assert.match(said[3], /^api graphql -f query=query \{ organization\(login: "a11ign"\) \{ repositories\(first: 100\) \{ pageInfo \{ hasNextPage endCursor \} nodes \{ name isArchived autoMergeAllowed isPrivate defaultBranchRef \{ name \} object\(expression: "HEAD:\.github\/workflows\/auto-arm\.yml"\)/);
  assert.ok(asked.every(({ env }) => JSON.stringify(env) === JSON.stringify({ GH_CONFIG_DIR: "/home/agent/workers/gh" })), "every call acts as the workers' account");
});

test("A11-291: doctor finds a repository with no merge flow: the merge flow row names it, says what to add, and fails the code host's row; with the flow it passes", async () => {
  const passingExec = execOf({ origin: GITHUB_ORIGIN });
  const passing = byName(await diagnose(dependencies({ readFile: () => WORKERS_HOST, exec: passingExec })));
  assert.deepEqual([passing["merge flow"].ok, passing["merge flow"].detail], [true, "a11ign/nbl-ui-netbox have a merge flow (auto-merge, the merge queue ruleset requiring `gate` and .github/workflows/auto-arm.yml, or, for a private repository, .github/workflows/merge-bot.yml)"]);
  const noFlowExec = execOf({ origin: GITHUB_ORIGIN, gh: ghFake(GH_LISTING, undefined, () => ({ autoMerge: false, workflow: false })) });
  const noFlow = byName(await diagnose(dependencies({ readFile: () => WORKERS_HOST, exec: noFlowExec })));
  const row = noFlow["merge flow"];
  assert.deepEqual([row.ok, row.detail], [false, "1 of 1 repositories have no merge flow, so an approved pull request in one waits for a person: a11ign/nbl-ui-netbox: auto-merge is not allowed, no .github/workflows/auto-arm.yml on its default branch, no active ruleset with a merge queue, `gate` is not a required check"]);
  assert.match(row.fix ?? "", /^a11ign\/nbl-ui-netbox: add \.github\/workflows\/auto-arm\.yml with its `gate` check/);
  assert.match(row.fix ?? "", /turn on "Allow auto-merge"/);
  assert.equal(noFlow["code host (github)"].ok, false, "a failing plugin row fails the code host's row");
  assert.equal(noFlow["code host (github)"].fix, row.fix);
  const noClone = byName(await diagnose(dependencies({ readFile: () => WORKERS_HOST })));
  assert.equal("merge flow" in noClone, false, "a host whose clones name no GitHub repository adds no row");
});

/**
 * The identities the code host is handed for a host file: the reviewer's claim, as the plugins' load reads it.
 * @param host the host file's text
 */
const claimed = async (host: string) => {
  let seen: unknown = "never asked";
  const plugins = fakeAgentOrgPlugins({ load: (providers, catalog, options) => { seen = options.deps.policy.claimIdentities.map(({ role, access }) => `${role}:${access}`); return loadEnabled(providers, catalog, options); } });
  await diagnose(dependencies({ readFile: () => host, agentOrgPlugins: plugins }));
  return seen;
};

test("A11-172: doctor hands the code host the review claim's identities (reviewer writes, scheduler reads) only on a machine that starts a reviewer", async () => {
  const withReviewer = (tickets: Record<string, unknown>) => JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { ...tickets, providers: { ...JSON.parse(HOST).tickets.providers, reviewer: { provider: "atomic" } } } });
  assert.deepEqual(await claimed(withReviewer({ drafts: false })), ["reviewer:write", "scheduler:read"]);
  assert.deepEqual(await claimed(withReviewer({ drafts: true })), [], "drafts are not reviewed, so nothing is claimed");
  assert.deepEqual(await claimed(HOST), [], "a machine with no reviewer has no claim to check");
});

test("HEY-75: a rate-limited gh makes the board's row a WARN that says when to ask again, and no failure of the code host's row", async () => {
  const declared = { tracker: [{ key: "", repo: "a11ign/nbl-ui-netbox", board: { owner: "a11ign", number: 1 } }], code: [{ key: "", repo: "a11ign/nbl-ui-netbox" }] };
  const healthy = execOf({ origin: GITHUB_ORIGIN });
  const exec: DoctorDependencies["exec"] = (file, arguments_, options) => {
    if (file !== "gh" || arguments_[0] === "extension") return healthy(file, arguments_, options);
    if (arguments_[0] === "auth") return { status: 0, stdout: "ghs_token\n", stderr: "" };
    if (arguments_[1] === "rate_limit") return { status: 0, stdout: JSON.stringify({ resources: { core: { remaining: 0, reset: 1_800_000_000 } } }), stderr: "" };
    if (arguments_.some((argument) => argument.includes("repositoryOwner"))) return { status: 1, stdout: "", stderr: "gh: API rate limit exceeded for 203.0.113.7" };
    return healthy(file, arguments_, options);
  };
  const host = JSON.stringify({ ...JSON.parse(HOST_WITH_PROJECT), gh: { workers: "/home/agent/workers" }, clones: { netbox: "/src/netbox" } });
  const row = byName(await diagnose(dependencies({ readFile: () => host, exec, hostPlace: async () => ({ kind: "place", place: PLACE }), declaredProject: async () => declared as Awaited<ReturnType<NonNullable<DoctorDependencies["declaredProject"]>>> })));
  const board = row["project board a11ign#1"];
  assert.deepEqual([board.ok, board.warning, board.detail], [true, true, "could not check: rate limited, retry after 2027-01-15T08:00:00Z"]);
  assert.equal(row["code host (github)"].ok, true);
});
