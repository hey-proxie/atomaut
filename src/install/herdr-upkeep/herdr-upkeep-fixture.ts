/**
 * No token: herdr, `git ls-remote`, herdr.dev and the service manager are stand-ins. What the herdr upkeep tests share (A11-184, A11-287, A11-500): the web UI's `plugins.json` entries and tags, and `world`, herdr and its surroundings as one upkeep run sees them.
 * Shipped, and not a test file, so `atomaut herdr-upkeep:rows` can run the upkeep on it on any host (HEY-29).
 * @module
 */
import { present } from "../../lib/present.ts";
import { wantedIntegrations } from "../herdr/herdr-integrations-wanted.ts";
import type { HerdrStatus, HerdrStatusFile, HerdrUpkeepDependencies as HerdrUpkeepDependencies } from "../herdr-upkeep.ts";
import { herdrUpkeep } from "../herdr-upkeep.ts";
import type { StandingFacts } from "../migration/standing-facts.types.ts";
import type { RunResult } from "../service.ts";
import { releaseLink } from "../terminal-holder/terminal-release-fixture.ts";
import type { InstallRecord, PluginIdentity, PluginWithSource, Start, State, StatusTextOptions, WebUiSource } from "./herdr-upkeep-fixture.types.ts";
import type { HerdrIntegration } from "./integrations.ts";

export const REPO = "devswha/herdr-web-ui";
export const OK: RunResult = { status: 0, stdout: "", stderr: "" };

/** `git ls-remote --tags` of the web UI, in the order git prints it (lexical, so v0.4.10 sorts before v0.4.9), with the peeled lines an annotated tag adds. */
export const TAGS = ["v0.4.9", "v0.4.10", "v0.4.11", "v0.4.12", "v0.4.13"].flatMap((tag, index) => [`${String(index).repeat(40)}\trefs/tags/${tag}`, `${"f".repeat(40)}\trefs/tags/${tag}^{}`]).join("\n");

export const OLD_ID = "devswha.herdr-web-ui";
export const NEW_ID = "devswha.ovis";
export const OLD_ROOT = "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-210f";
export const NEW_ROOT = "/h/.config/herdr/plugins/github/devswha.ovis-aa47";

/** The commit every stand-in install resolves to. */
const INSTALLED_COMMIT = "d5a35b7a44ad864ec75581457bfcaa144b22a9e5";
const PINNED_COMMIT = "35bf28fa1234567890abcdef1234567890abcdef";

/** One entry of herdr's `plugins.json` as herdr 0.9.3 writes it: the web UI under manifest id `id`, from `source`. */
const entryOf = (id: string, source: WebUiSource): object => ({
  plugin_id: id, version: "0.4.12", plugin_root: id === NEW_ID ? NEW_ROOT : OLD_ROOT,
  source: {
    kind: "github", owner: "devswha", repo: "herdr-web-ui", ...(source.ref !== false && { requested_ref: source.ref }), resolved_commit: source.commit ?? PINNED_COMMIT,
    ...(source.installedAt !== undefined && { installed_unix_ms: source.installedAt }),
  },
});

/** One entry of herdr's `plugins.json`: the web UI under manifest id `id`, asked for at `ref` (null for none), resolved to `commit` and installed at `installedAt` (`at`). */
export const webUi = (id: string, ref: string | false, at: Readonly<InstallRecord> = {}): object => entryOf(id, { ref, ...at });

/** The text of `plugins.json` holding the web UI under its old id, asked for at `ref` and resolved to `commit`. */
export const pluginsJson = (ref: string | false, commit = PINNED_COMMIT): string => JSON.stringify([webUi(OLD_ID, ref, { commit })]);

/** `herdr integration status` as herdr 0.9.3 prints it, with `claude`, `codex` and `opencode` the states of the three agents; the opencode line's path is the one measured on the box 2026-12-06. A herdr build that PREDATES OpenCode prints no opencode line at all: `unlisted` names the agents whose line herdr omits (PR review, 2026-12-06). */
export const statusText = (claude: string, codex: string, { opencode = "current (v13)", unlisted = [] }: StatusTextOptions = {}): string =>
  [["pi", "not installed (/h/.pi/herdr-agent-state.ts)"], ["claude", `${claude} (/h/.claude/hooks/herdr-agent-state.sh)`],
    ["codex", `${codex} (/h/.codex/herdr-agent-state.sh)`], ["opencode", `${opencode} (/h/.config/opencode/plugins/herdr-agent-state.js)`]]
    .filter(([name]) => !unlisted.includes(name))
    .map(([name, line]) => `${name}: ${line}`)
    .join("\n") + "\n";

/** What `herdr plugin install` prints: several lines on stdout, and a warning on stderr. */
export const INSTALL_STDOUT = ["building devswha/herdr-web-ui", "bun install", "installed devswha.ovis"];

const isWebUi = (plugin: object): boolean => (plugin as PluginWithSource).source?.repo === "herdr-web-ui";

/** What a host has been told once, kept in memory: a world writes no file. */
function toldOnce(): StandingFacts {
  const said = new Set<string>();
  return (key, line, say) => {
    if (line === null) return void said.delete(key);
    if (!said.has(key)) say(line);
    said.add(key);
  };
}

/** A world: what it holds (`state`), and what it saw: herdr's calls, the env each ran with, the terminal's restarts and the status files written. */
class HerdrWorld {
  readonly state: State;
  readonly calls: string[] = [];
  readonly envs: Record<string, string | undefined>[] = [];
  readonly restarts: string[] = [];
  readonly statuses: HerdrStatus[] = [];

  private readonly start: Start;
  private readonly standing = toldOnce();

  constructor(start: Start) {
    this.start = start;
    const ref = start.ref === undefined ? "v0.4.13" : start.ref;
    const plugins = start.plugins ?? (start.installed === false ? [] : [webUi(OLD_ID, ref)]);
    this.state = { claude: start.claude ?? "current (v10)", codex: start.codex ?? "current (v8)", opencode: start.opencode ?? "current (v13)", ref: ref === false ? null : ref, plugins, unbuilt: start.unbuilt ?? [], release: start.release ?? false };
  }

  /** The upkeep's seams over this world. */
  deps(): HerdrUpkeepDependencies {
    const { start } = this;
    return {
      herdr: (arguments_, environment) => this.herdr(arguments_, environment), pluginsJson: () => this.pluginsText(), standing: this.standing, integrations: () => wantedIntegrations({ env: { PATH: "/usr/bin:/bin" }, home: "/h", exists: (path) => this.exists(path) }),
      remoteTags: (repository) => { this.calls.push(`git ls-remote --tags ${repository}`); return start.remote ?? TAGS; },
      bunDir: () => (start.bun === undefined ? "/h/.bun/bin" : (start.bun === false ? null : start.bun)), path: "/usr/bin:/bin",
      exists: (path) => this.exists(path), realpath: releaseLink, pluginAction: (root, arguments_, environment) => this.pluginAction(root, arguments_, environment),
      lastStatus: () => start.last ?? { kind: "absent" }, terminalState: () => start.terminal ?? "running", restartTerminal: () => this.restart(),
      newestHerdr: start.newest ?? { version: "0.9.5" }, writeStatus: (status) => { this.statuses.push(status); },
      now: () => Date.parse("2026-10-24T10:00:00.000Z"),
    };
  }

  /** Whether the plugin's root holds `path`: its release, its install step, or a build folder that is not missing. */
  private exists(path: string): boolean {
    if (path.endsWith("/opencode")) return path === { path: "/usr/bin/opencode", config: "/h/.config/opencode", nowhere: null }[this.start.opencodeOn ?? "path"];
    if (path.endsWith("/from-source")) return false;
    if (path.includes("/.ovis/")) return this.state.release;
    if (path.endsWith("/scripts/plugin-launch.ts")) return this.start.launcher === true;
    return this.state.unbuilt.every((folder) => !path.endsWith(`/${folder}`));
  }

  /** The plugin's own step, `arguments_` run in `root` with `environment`: recorded, and it downloads the release unless it is refused or the world's builds fail. */
  private pluginAction(root: string, arguments_: readonly string[], environment: Readonly<Record<string, string | undefined>>): RunResult {
    const line = `sh ${arguments_.join(" ")}`;
    this.calls.push(`${line} in ${root}`);
    this.envs.push(environment);
    if ((this.start.fail ?? []).includes(line)) return { status: 1, stdout: "", stderr: "no network" };
    if (this.start.buildFails !== true && this.start.unchanged !== true) this.state.release = true;
    return OK;
  }

  /** herdr run with `arguments_` and `environment`: recorded, and answered. */
  private herdr(arguments_: readonly string[], environment: Readonly<Record<string, string | undefined>> | undefined): RunResult {
    const line = arguments_.join(" ");
    this.calls.push(line);
    if (environment !== undefined) this.envs.push(environment);
    if ((this.start.fail ?? []).includes(line)) return { status: 1, stdout: "", stderr: `herdr: ${line} refused\nmore` };
    return this.answer(arguments_);
  }

  /** What herdr answers `arguments_` with, changing the world as herdr would. */
  private answer(arguments_: readonly string[]): RunResult {
    const [noun, verb, name] = arguments_;
    if (noun === "integration" && verb === "status") return { status: 0, stdout: statusText(this.state.claude, this.state.codex, { opencode: this.state.opencode, unlisted: this.start.unlisted }), stderr: "" };
    if (noun === "integration" && verb === "install") return this.installIntegration(name as HerdrIntegration);
    if (noun === "plugin" && verb === "install") return this.installPlugin(arguments_[arguments_.indexOf("--ref") + 1]);
    if (noun === "plugin" && verb === "uninstall") return this.uninstallPlugin(name);
    return { status: 1, stdout: "", stderr: `unexpected herdr ${arguments_.join(" ")}` };
  }

  /** `herdr integration install`: the integration of the agent `name` is current, unless the world is `unchanged`. The version of each is the one measured on the box 2026-12-06. */
  private installIntegration(name: HerdrIntegration): RunResult {
    if (this.start.unchanged !== true) this.state[name] = name === "claude" ? "current (v10)" : (name === "codex" ? "current (v8)" : "current (v13)");
    return OK;
  }

  /** `herdr plugin install` at `ref`: the web UI moves there and is built, unless the world is `unchanged` or its build fails; a `rename` adds the new entry. */
  private installPlugin(ref: string): RunResult {
    if (this.start.unchanged !== true) this.moveTo(ref);
    return { status: 0, stdout: `${INSTALL_STDOUT.join("\n")}\n`, stderr: "warning: the manifest id changed\n" };
  }

  /** The web UI installed at `ref`. */
  private moveTo(ref: string): void {
    const { start, state } = this;
    state.ref = ref;
    if (start.buildFails !== true) state.unbuilt = [];
    const installed = { commit: INSTALLED_COMMIT, installedAt: 2000 };
    state.plugins = start.rename === true ? [...state.plugins, webUi(NEW_ID, ref, installed)] : state.plugins.map((plugin) => (isWebUi(plugin) ? webUi(OLD_ID, ref, installed) : plugin));
  }

  /** `herdr plugin uninstall`: the entry whose id is `id` goes, unless it `lingers`. */
  private uninstallPlugin(id: string): RunResult {
    if (this.start.lingers !== true) this.state.plugins = this.state.plugins.filter((plugin) => (plugin as PluginIdentity).plugin_id !== id);
    return OK;
  }

  /** The terminal's restart: refused when `restartFails`, else recorded. */
  private restart(): void {
    if (this.start.restartFails === true) throw new Error("the service manager refused the restart\nmore");
    this.restarts.push(`terminal after ${this.state.ref}`);
    this.calls.push("terminal restarted");
  }

  /** The text of the world's `plugins.json`, or null when it lists nothing. */
  private pluginsText(): string | null {
    const { start, state } = this;
    return state.plugins.length === 0 && start.extraPlugins === undefined ? null : JSON.stringify([...state.plugins, ...(start.extraPlugins ?? [])]);
  }
}

/** The status file the run of `ran` wrote, as the next run reads it. */
export const afterRun = (ran: ReturnType<typeof world>): HerdrStatusFile => ({ kind: "status", status: present(ran.statuses.at(-1), "the last status the run wrote") });

/** herdr and its surroundings as one upkeep run sees them, from `start`: every call is recorded. */
export function world(start: Start = {}) {
  const stand = new HerdrWorld(start);
  const dependencies = stand.deps();
  return { deps: dependencies, state: stand.state, calls: stand.calls, envs: stand.envs, restarts: stand.restarts, statuses: stand.statuses, run: () => herdrUpkeep(dependencies) };
}

/** The plugin installs among `calls`. */
export const installs = (calls: string[]): string[] => calls.filter((call) => call.startsWith("plugin install"));
export const NEWER = `${TAGS}\n${"9".repeat(40)}\trefs/tags/v0.4.14`;
