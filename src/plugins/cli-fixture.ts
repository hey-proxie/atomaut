/** Scratch host files and the plugin a command leaves, shared by the `plugin` command's tests in `cli*.test.ts`. */
import { after } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseTicketSettings } from "../ticket-mode/settings/settings.ts";
import { type Outgoing, runPlugin } from "./cli.ts";
import { buildCatalog } from "./registry.ts";
import type { CatalogPlugin, PluginSettings } from "./manifest.ts";

export const RUN = "post {prs} into {dir}";
export const NOTE = "a note the person wrote, which a write keeps";

/** A host file as a person writes it: a `_` note and a layout that a write must not churn. */
export const HOST = `{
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

type Run = Readonly<{ status: number; out: string; err: string }>;

/** Every scratch folder a test made, removed once the file's tests are done: a test that fails leaves nothing behind. */
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** What loading the plugin a change leaves records, so a test reads which plugins were released, with which settings, and in what order against the write. */
export type Left = { plugin: string; settings: PluginSettings; hostBefore: string };

/**
 * A plugin that is left: it answers `machineName`, and releases as `release` says (nothing to release by default).
 * @param over what the plugin answers and does, where it differs from the default
 * @param left the list each plugin that is left is recorded in, with its settings and the host file as it was
 * @param hostPath the host file, read before the plugin is released, or empty for none
 */
const leaving = (over: Partial<Outgoing> = {}, left: Left[] = [], hostPath = ""): ((plugin: CatalogPlugin, settings: PluginSettings) => Promise<Outgoing>) => async (plugin, settings) => {
  left.push({ plugin: plugin.name, settings, hostBefore: hostPath === "" ? "" : readFileSync(hostPath, "utf8") });
  return { machineName: null, release: () => ({ ok: true, detail: "" }), ...over };
};
/**
 * A scratch host file holding `initial`, and a runner of one command against it that captures what it says. `outgoing` answers for a plugin the command leaves.
 * @param initial the host file's text when the test starts
 * @param project the project file's path, or undefined for none
 * @param outgoing answers for the plugin a command leaves, given the host file's path and the list it is recorded in
 */
type OutgoingOf = (hostPath: string, left: Left[]) => ReturnType<typeof leaving>;

type Place = { hostPath: string; project?: string; outgoing?: OutgoingOf; left: Left[] };

export function scratch(initial: string = HOST, project?: string, outgoing?: OutgoingOf) {
  const dir = mkdtempSync(join(tmpdir(), "plugin-cli-"));
  made.push(dir);
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, initial);
  const left: Left[] = [];
  const run = (...argv: string[]) => runAgainst({ hostPath, project, outgoing, left }, argv);
  const text = () => readFileSync(hostPath, "utf8");
  const backup = () => (existsSync(`${hostPath}.bak`) ? readFileSync(`${hostPath}.bak`, "utf8") : null);
  return { dir, hostPath, run, text, backup, left };
}

async function runAgainst(place: Place, argv: string[]): Promise<Run> {
  const out: string[] = [];
  const err: string[] = [];
  const status = await runPlugin(argv, { hostPath: place.hostPath, catalog: buildCatalog(), log: (line) => out.push(line), error: (line) => err.push(line), projectPath: place.project, outgoing: (place.outgoing ?? ((path, seen) => leaving({}, seen, path)))(place.hostPath, place.left) });
  return { status, out: out.join("\n"), err: err.join("\n") };
}


export const settingsOf = (text: string) => parseTicketSettings(JSON.parse(text));
export type Scratch = ReturnType<typeof scratch>;
/** A project's declaration with a messaging key (paths under the scratch home's `.config/agent-org/`), written beside a host file whose `primary` project it is. */
export const TOKEN = join(homedir(), ".config", "agent-org", "telegram-token");
export const CHAIRMAN = join(homedir(), ".config", "agent-org", "telegram-chairman.json");
export const MESSAGING = { provider: "telegram", tokenFile: TOKEN, chairmanFile: CHAIRMAN, summary: { at: "08:00" } };
export const projectOf = (messaging?: Record<string, unknown>) => `${JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 1 } }], code: [{ key: "", repo: "a11ign/agent-org" }], ...(messaging === undefined ? {} : { messaging }) }, null, 2)}\n`;
