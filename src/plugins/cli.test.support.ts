/**
 * Split out of `src/plugins/cli.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: CHAIRMAN, HOST, Left, MESSAGING, NOTE, PLACEHOLDER, RELEASED, RUN, Run, SLACK_INSTALL, STARTING_POINTS, SWITCHED, Scratch, TAILNET, TERMINAL_ON_TAILNET, TOKEN, WITH_REVIEWER, assertAccepted, assertEveryCommandAccepted, assertReleasedFirst, assertTerminalAfterSwitch, entriesOf, filledIn, hostOf, leaving, leavingTailscale, leavingWhileTheFileChanges, made, projectOf, refusalSaid, scratch, settingsOf, shellWords.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseTicketSettings } from "../ticket-mode/settings.ts";
import { type Outgoing, planContextOf, runPlugin } from "./cli.ts";
import { pluginHealth } from "./health.ts";
import { buildCatalog } from "./registry.ts";
import type { CatalogPlugin, PluginSettings, StepResult } from "./manifest.ts";

export const RUN = "post {prs} into {dir}";

export const PLACEHOLDER = "<your instruction, naming {prs} and {dir}>";

export const SLACK_INSTALL = `atomaut plugin install slack --set 'run=${PLACEHOLDER}' --confirm`;

export const NOTE = "a note the person wrote, which a write keeps";

export /** A host file as a person writes it: a `_` note and a layout that a write must not churn. */
const HOST = `{
  "_note": "${NOTE}",
  "clones": { "app": "/tmp/app" },
  "tickets": {
    "providers": {
      "tracker": { "provider": "linear" },
      "publish": { "provider": "slack", "run": "${RUN}", "connectors": ["^mcp__slack__send"] },
      "exposure": { "provider": "tailscale", "port": 5000 }
    }
  }
}
`;

export type Run = Readonly<{ status: number; out: string; err: string }>;

export /** Every scratch folder a test made, removed once the file's tests are done: a test that fails leaves nothing behind. */
const made: string[] = [];

export /** What loading the plugin a change leaves records, so a test reads which plugins were released, with which settings, and in what order against the write. */
type Left = { plugin: string; settings: PluginSettings; hostBefore: string };

export /** A plugin that is left: it answers `machineName`, and releases as `release` says (nothing to release by default). */
const leaving = (over: Partial<Outgoing> = {}, left: Left[] = [], hostPath = ""): ((plugin: CatalogPlugin, settings: PluginSettings) => Promise<Outgoing>) => async (plugin, settings) => {
  left.push({ plugin: plugin.name, settings, hostBefore: hostPath === "" ? "" : readFileSync(hostPath, "utf8") });
  return { machineName: null, release: () => ({ ok: true, detail: "" }), ...over };
};

export /** Switching to `local` from a host whose terminal is `terminal` leaves `expected` as the exposure's terminal. */
async function assertTerminalAfterSwitch(terminal: string, expected: string | undefined): Promise<void> {
  const host = scratch(SWITCHED.replace(TERMINAL_ON_TAILNET, terminal), undefined, leavingTailscale([]));
  const result = await host.run("enable", "local");
  assert.equal(result.status, 0, result.err);
  assert.equal(JSON.parse(host.text()).tickets.providers.exposure.terminal, expected, terminal);
}

export /** `command` on the enabled tailscale releases it while the host file is as it was, and says so. */
async function assertReleasedFirst(command: string): Promise<void> {
  const released: string[] = [];
  const host = scratch(SWITCHED, undefined, leavingTailscale(released));
  const result = await host.run(command, "tailscale");
  assert.equal(result.status, 0, result.err);
  assert.deepEqual(released, [SWITCHED], `${command}: released before the file changed`);
  assert.match(result.out, /took this board's tailscale serve entries off the tailnet/);
}

export /** A scratch host file holding `initial`, and a runner of one command against it that captures what it says. `outgoing` answers for a plugin the command leaves. */
function scratch(initial: string = HOST, project?: string, outgoing?: (hostPath: string, left: Left[]) => ReturnType<typeof leaving>) {
  const dir = mkdtempSync(join(tmpdir(), "plugin-cli-"));
  made.push(dir);
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, initial);
  const left: Left[] = [];
  const run = async (...argv: string[]): Promise<Run> => {
    const out: string[] = [];
    const err: string[] = [];
    const status = await runPlugin(argv, { hostPath, catalog: buildCatalog(), log: (line) => out.push(line), error: (line) => err.push(line), projectPath: project, outgoing: (outgoing ?? ((path, seen) => leaving({}, seen, path)))(hostPath, left) });
    return { status, out: out.join("\n"), err: err.join("\n") };
  };
  const text = () => readFileSync(hostPath, "utf8");
  const backup = () => (existsSync(`${hostPath}.bak`) ? readFileSync(`${hostPath}.bak`, "utf8") : null);
  return { dir, hostPath, run, text, backup, left };
}

export const settingsOf = (text: string) => parseTicketSettings(JSON.parse(text));

export type Scratch = ReturnType<typeof scratch>;

export /** Runs the command `argv`, which `host` must refuse, and answers what it said on stderr. */
async function refusalSaid(host: Scratch, ...argv: string[]): Promise<string> {
  const { status, err } = await host.run(...argv);
  assert.equal(status, 1, argv.join(" "));
  return err;
}

export /** A project's declaration with a messaging key (paths under the scratch home's `.config/agent-org/`), written beside a host file whose `primary` project it is. */
const TOKEN = join(homedir(), ".config", "agent-org", "telegram-token");

export const CHAIRMAN = join(homedir(), ".config", "agent-org", "telegram-chairman.json");

export const MESSAGING = { provider: "telegram", tokenFile: TOKEN, chairmanFile: CHAIRMAN, summary: { at: "08:00" } };

export const projectOf = (messaging?: Record<string, unknown>) => `${JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 1 } }], code: [{ key: "", repo: "a11ign/agent-org" }], ...(messaging === undefined ? {} : { messaging }) }, null, 2)}\n`;

export const TAILNET = "agents.tail1234.ts.net";

export const TERMINAL_ON_TAILNET = `https://${TAILNET}:9444/?ws={workspace}&pane={pane}&view=terminal`;

export const RELEASED = "took this board's tailscale serve entries off the tailnet: ui (port 9500), terminal (port 9501)";

export const SWITCHED = `{
  "clones": { "app": "/tmp/app" },
  "tickets": {
    "providers": {
      "exposure": { "provider": "tailscale", "port": 5000, "uiPort": 5001, "terminal": "${TERMINAL_ON_TAILNET}", "tailnetPorts": { "ui": 9500, "terminal": 9501 } }
    }
  }
}
`;

export /** The plugin a command leaves, as the CLI loads it: it answers `machineName`, records the host file as it was when it was released, and releases as `outcome` says. */
function leavingTailscale(seen: string[], { machineName = TAILNET as string | null, outcome = { ok: true, detail: RELEASED } as { ok: boolean; detail: string } } = {}) {
  return (hostPath: string, left: Left[]) => async (plugin: CatalogPlugin, settings: PluginSettings): Promise<Outgoing> => {
    left.push({ plugin: plugin.name, settings, hostBefore: readFileSync(hostPath, "utf8") });
    return { machineName, release: () => { seen.push(readFileSync(hostPath, "utf8")); return outcome; } };
  };
}

export /** The plugin a command leaves, when the host file is changed by someone else while it is being released: `restored` records what it was asked to put back. */
function leavingWhileTheFileChanges(restored: StepResult[], putBack: StepResult = { ok: true, detail: "put back" }) {
  const released: StepResult = { ok: true, detail: RELEASED, settings: { released: [{ service: "ui", port: 9500, local: 5001 }] } };
  return (hostPath: string, left: Left[]) => async (plugin: CatalogPlugin, settings: PluginSettings): Promise<Outgoing> => {
    left.push({ plugin: plugin.name, settings, hostBefore: readFileSync(hostPath, "utf8") });
    return {
      machineName: TAILNET,
      release: () => { writeFileSync(hostPath, readFileSync(hostPath, "utf8").replace('"app"', '"other"')); return released; },
      restore: (given) => { restored.push(given); return putBack; },
    };
  };
}

export // A11-161: the publisher and the reviewer are plugins like the rest: installed, enabled, disabled, configured and uninstalled with `atomaut plugin`, and the reviewer's `required` is the concern's own setting.
const WITH_REVIEWER = HOST.replace('"exposure"', '"reviewer": { "provider": "atomic" },\n      "exposure"');

export const hostOf = (providers: Record<string, unknown>) => JSON.stringify({ clones: { app: "/tmp/app" }, tickets: { providers } });

export const STARTING_POINTS: readonly (readonly [string, Record<string, unknown>, Record<string, unknown> | undefined])[] = [
  ["nothing set", {}, undefined],
  ["tailscale on", { exposure: { provider: "tailscale" } }, undefined],
  ["tailscale off", { exposure: { provider: "tailscale", enabled: false } }, undefined],
  ["voice on", {}, { provider: "voice" }],
  ["voice off", {}, { provider: "voice", enabled: false }],
  ["telegram", {}, MESSAGING],
  ["github-issues", { tracker: { provider: "github-issues" } }, undefined],
];

export /** Runs every install command the page would show on the `hostText` and `projectText` files. */
async function assertEveryCommandAccepted(hostText: string, projectText: string): Promise<void> {
  const entries = await entriesOf(scratch(hostText), scratch(projectText));
  const offered = entries.filter(({ installed }) => !installed);
  assert.ok(offered.length > 0);
  for (const { installCommand } of offered) await assertAccepted(installCommand, hostText, projectText);
}

export /** The entry the Plugins page would show for each plugin, read from the files of `host` and `project`. */
async function entriesOf(host: Scratch, project: Scratch) {
  const { providers, messaging, catalog } = await planContextOf({ hostPath: host.hostPath, projectPath: project.hostPath, catalog: buildCatalog() });
  const health = pluginHealth({ catalog, providers, messaging, load: { loaded: [], unbuilt: [], refusals: [] }, checks: {}, version: "v0.0.0" });
  return health.concerns.flatMap((concern) => concern.plugins);
}

export /** Runs `installCommand` as pasted, on fresh copies of the `hostText` and `projectText` files, and fails unless the CLI accepts it. */
async function assertAccepted(installCommand: string, hostText: string, projectText: string): Promise<void> {
  const [program, subcommand, ...argv] = shellWords(installCommand).map(filledIn);
  assert.deepEqual([program, subcommand], ["atomaut", "plugin"]);
  const project = scratch(projectText);
  const { status, err } = await scratch(hostText, project.hostPath).run(...argv);
  assert.equal(status, 0, `${installCommand}: ${err}`);
}

export /** A `word` of a printed command, with the person's own value where its placeholder stood (HEY-268). */
const filledIn = (word: string): string => word.replace(`run=${PLACEHOLDER}`, `run=${RUN}`);

export /** The words a real shell makes of `command`, as a person who pastes it would have them. */
function shellWords(command: string): string[] {
  const { status, stdout, stderr } = spawnSync("bash", ["-c", `printf '%s\\0' ${command}`], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return stdout.split("\0").slice(0, -1);
}
