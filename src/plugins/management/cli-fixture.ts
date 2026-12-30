/** Scratch host files and the plugin a command leaves, shared by the `plugin` command's tests in `cli*.test.ts`. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import { parseTicketSettings } from "../../ticket-mode/settings/settings-parse.ts";
import { buildCatalog } from "../registry.ts";
import { runPlugin } from "./cli.ts";
import type { Outgoing } from "./cli.types.ts";
import type { Left, OutgoingFactory, OutgoingOf, Place, Run } from "./cli-fixture.types.ts";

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

/** Every scratch folder a test made, removed once the file's tests are done: a test that fails leaves nothing behind. */
const made: string[] = [];
after(() => { for (const directory of made) rmSync(directory, { recursive: true, force: true }) });

/**
 * A plugin that is left: it answers `machineName`, and releases as `release` says (nothing to release by default).
 * @param over what the plugin answers and does, where it differs from the default
 * @param left the list each plugin that is left is recorded in, with its settings and the host file as it was
 * @param hostPath the host file, read before the plugin is released, or empty for none
 */
export const leaving = (over: Partial<Outgoing> = {}, left: Left[] = [], hostPath = ""): OutgoingFactory => async (plugin, settings) => {
  left.push({ plugin: plugin.name, settings, hostBefore: hostPath === "" ? "" : readFileSync(hostPath, "utf8") });
  return { machineName: null, release: () => ({ ok: true, detail: "" }), ...over };
};

export function scratch(initial: string = HOST, project?: string, outgoing?: OutgoingOf) {
  const directory = mkdtempSync(join(tmpdir(), "plugin-cli-"));
  made.push(directory);
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, initial);
  const left: Left[] = [];
  const run = (...argv: string[]) => runAgainst({ hostPath, project, outgoing, left }, argv);
  const text = () => readFileSync(hostPath, "utf8");
  const backup = () => (existsSync(`${hostPath}.bak`) ? readFileSync(`${hostPath}.bak`, "utf8") : null);
  return { directory, hostPath, run, text, backup, left };
}

async function runAgainst(place: Place, argv: string[]): Promise<Run> {
  const out: string[] = [];
  const error: string[] = [];
  const status = await runPlugin(argv, { hostPath: place.hostPath, catalog: buildCatalog(), log: (line) => { out.push(line); }, error: (line) => { error.push(line); }, projectPath: place.project, outgoing: (place.outgoing ?? ((path, seen) => leaving({}, seen, path)))(place.hostPath, place.left) });
  return { status, out: out.join("\n"), err: error.join("\n") };
}

export const settingsOf = (text: string) => parseTicketSettings(JSON.parse(text));
/** A project's declaration with a messaging key (paths under the scratch home's `.config/agent-org/`), written beside a host file whose `primary` project it is. */
export const TOKEN = join(homedir(), ".config", "agent-org", "telegram-token");
export const CHAIRMAN = join(homedir(), ".config", "agent-org", "telegram-chairman.json");
export const MESSAGING = { provider: "telegram", tokenFile: TOKEN, chairmanFile: CHAIRMAN, summary: { at: "08:00" } };
export const projectOf = (messaging?: Record<string, unknown>) => `${JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "a11ign/agent-org", board: { owner: "a11ign", number: 1 } }], code: [{ key: "", repo: "a11ign/agent-org" }], ...(messaging !== undefined && { messaging }) }, null, 2)}\n`;

/** Re-exported for a held test that still imports it from here; the type lives in cli-fixture.types.ts. */
export type { Scratch } from "./cli-fixture.types.ts";

/**
 * The output of a run of the plugin command, once it has finished.
 * @param run the run to wait for
 */
export const outOf = async (run: Promise<Run>): Promise<string> => {
  const result = await run;
  return result.out;
};

/**
 * The error text of a run of the plugin command, once it has finished.
 * @param run the run to wait for
 */
export const errorOf = async (run: Promise<Run>): Promise<string> => {
  const result = await run;
  return result.err;
};

/**
 * The exit status of a run of the plugin command, once it has finished.
 * @param run the run to wait for
 */
export const statusOf = async (run: Promise<Run>): Promise<number> => {
  const result = await run;
  return result.status;
};
