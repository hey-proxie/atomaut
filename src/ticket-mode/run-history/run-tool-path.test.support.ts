/**
 * An installed tool with real version folders, and the update's own swap and prune, for the tests of the path a run is told to call (HEY-597).
 */
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { pruneVersions } from "../../install/tool-copy/tool-install.ts";
import { swapCurrent } from "../../install/tool-copy/tool-install/current-version.ts";
import { currentLink, versionFolder } from "../../install/tool-copy/tool-versions.ts";
import { versionsInUse } from "../../install/update/wiring/services-and-queue.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { herdrName, ticketDirectory } from "../pool/pool.ts";
import { BRIEF_FILE, OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { Made, ToolWords } from "./run-tool-path.types.ts";

const VERSIONS = ["v0.1.0", "v0.2.0", "v0.3.0"] as const;

/**
 * A tool directory on the first of three versions. An update builds its version as it lands, and each `bin.ts` prints the path node runs it from and its arguments. `hookNow` is the hook an instance started
 * through `current` gets.
 */
export function installedTool() {
  const tool = join(temporaryDirectory("ticket-tool-path-"), "tool");
  build(tool, VERSIONS[0]);
  return {
    tool,
    binOf: (index: number) => join(realpathSync(tool), "versions", VERSIONS[index], "src", "bin.ts"),
    hookNow: () => ({ node: process.execPath, bin: realpathSync(join(currentLink(tool), "src", "bin.ts")) }),
    update: (made: Made, to: number) => updateTo(tool, made, VERSIONS[to]),
  };
}

/** As `atomaut update` does it: the process of the version `current` names in `tool` swaps to `version`, then prunes what no run of `made` uses. Returns the versions removed. */
function updateTo(tool: string, made: Made, version: string): string[] {
  const self = realpathSync(currentLink(tool));
  build(tool, version);
  const inUse = versionsInUse(made.store.get(), { state: join(made.root, "state"), now: 0, alive: () => false });
  return pruneVersions({ tool, inUse: inUse ?? [], self });
}

function build(tool: string, version: string): void {
  const source = join(versionFolder(tool, version), "src");
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, "bin.ts"), "console.log(import.meta.filename, ...process.argv.slice(2));\n");
  swapCurrent(tool, version);
}

export const briefOf = (made: Made, key: string): string => readFileSync(join(ticketDirectory(made.settings, key), BRIEF_FILE), "utf8");

/** The words `brief` gives for running `command`, as a shell would split them. */
export function commandIn(brief: string, command: string): ToolWords {
  const found = new RegExp(`([^\\s\`]+) ([^\\s\`]+/src/bin\\.ts) ${command}`).exec(brief);
  if (found === null) throw new Error(`the brief names no ${command} command`);
  return [found[1], found[2]];
}

/** The worker of the run `key` in `made` goes idle with `outcome` written, and the pool reads it. */
export async function endRun(made: Made, key: string, outcome: Record<string, unknown>): Promise<void> {
  made.status.set(herdrName(key), "idle");
  writeFileSync(join(ticketDirectory(made.settings, key), OUTCOME_FILE), JSON.stringify(outcome));
  await made.pool.tick();
}

export const DRAFT = { kind: "draft-pr", prs: [{ repo: "a/b", url: "https://github.com/a/b/pull/1" }] };

/** A transcript saved in `made` for the run `key`, so that a later round of the run resumes its session. */
export function keepSession(made: Made, key: string): void {
  const folder = join(made.root, "transcripts", "p");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `session-t-${key.toLowerCase()}.jsonl`), "{}\n");
}
