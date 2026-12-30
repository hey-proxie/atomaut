/** The fake deps, the stub team and the tracker preflight the tracker rows' tests share. */

import { present } from "../../../src/lib/present.ts";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { fakePluginRepairs } from "../../../src/plugins/fakes/repairs.ts";
import { createFakeTracker } from "../../../src/plugins/fakes/tracker.ts";
import type { TrackerPreflight } from "../checks.types.ts";
import { doctorChecks } from "../index.ts";
import type { AskedRequest, SentOperation } from "../index.types.ts";

export const KEY = "lin_api_SECRETSECRETSECRET";
const MCP = "Checking MCP server health…\n\nlinear: https://mcp.linear.app/mcp (HTTP) - ✔ Connected\n";

/**
 * Fake deps whose `security` prints the key (or fails) and whose `claude mcp list` prints `mcp` (or cannot run).
 * @param given the fake deps' answers
 * @param given.key the key `security` prints, or null when it cannot be found
 * @param given.mcp the output of `claude mcp list`, or null when `claude` cannot run
 * @param given.files the files the fake deps can read, by path
 * @param given.modes the file modes the fake deps report, by path
 */
export const dependenciesWith = ({ key = KEY as string | null, mcp = MCP as string | null, files = {} as Record<string, string>, modes = {} as Record<string, number> } = {}) => fakePluginDependencies({
  exec: (file, arguments_) => {
    if (file === "security") return key === null ? { status: 44, stdout: "", stderr: "could not be found" } : { status: 0, stdout: `${key}\n`, stderr: "" };
    if (file === "claude" && arguments_.join(" ") === "mcp list") return mcp === null ? { status: null, stdout: "", stderr: "not found" } : { status: 0, stdout: mcp, stderr: "" };
    return { status: null, stdout: "", stderr: "cannot start" };
  },
  readFile: (path) => files[path] ?? (() => { throw new Error("ENOENT"); })(),
  mode: (path) => modes[path] ?? null,
});

/**
 * A Linear that answers the team the `ticket label` row asks for (FAKE, unless `teams` says) and the labels it can give a ticket, and records the variables of each call.
 * @param given the team's labels and the workspace's
 * @param given.labels the labels the team has
 * @param given.teams the teams Linear answers with
 * @param given.groups the label groups Linear answers with
 * @param given.workspace the workspace's labels
 */
export function labelLinear({ labels = ["Ticket mode", "Bug"] as string[], teams = [{ id: "t1", key: "FAKE" }], groups = [] as string[], workspace = [] as string[] } = {}) {
  const asked: AskedRequest[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body)) as SentOperation;
    asked.push({ query, variables, key: new Headers(init?.headers).get("authorization") });
    const data = query.includes("issueLabels")
      ? { issueLabels: { nodes: [...labels.map((name) => ({ name, isGroup: false })), ...groups.map((name) => ({ name, isGroup: true })), ...workspace.map((name) => ({ name, isGroup: false }))], pageInfo: { hasNextPage: false, endCursor: null } } }
      : { teams: { nodes: teams } };
    return Response.json({ data }, { status: 200 });
  };
  return { asked, fetch };
}

/**
 * The ticket label row. A label is picked only from exactly one candidate: the team's label and the workspace's of the same name count as two, and so do labels that differ only in case.
 * @param settings the tracker block's settings
 * @param over the fake deps to change for this row
 */
export const labelRow = async (settings: Record<string, unknown>, over: Parameters<typeof fakePluginDependencies>[0] = {}) => {
  const checks = await doctorChecks(settings, { ...dependenciesWith(), ...over });
  return present(checks.find(({ name }) => name === "ticket label"), "the ticket label doctor check");
};

/** A fetch that cannot reach Linear at all. */
export const refused: typeof globalThis.fetch = () => Promise.reject(new Error("fetch failed"));

/** The tracker the rows ask, over core's `fake`: its one team, FAKE, and what it holds. */
export const preflightOf = (fake: ReturnType<typeof createFakeTracker>): TrackerPreflight => ({ filingTeam: async () => "FAKE", setup: fake.setup, readTicket: (key) => fake.read(key) });

export const SETTINGS = { plannedState: "Planned", workingState: "In Progress" };

/** The fake's team as a new one, with no label, and the host file as onboard leaves it. */
export function emptyTeam() {
  const fake = createFakeTracker();
  fake.setFiling({ labels: { FAKE: [] } });
  const host = { tickets: { providers: { tracker: { provider: "linear", ...SETTINGS } } } };
  return { fake, repairs: fakePluginRepairs({ host }) };
}
