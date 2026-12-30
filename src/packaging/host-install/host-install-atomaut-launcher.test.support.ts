/**
 * Test support: the scratch hosts and stub tools the two `host-install-atomaut-launcher` test files install into.
 */
import "../host-units-project.ts";

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { homeHostConfig } from "../../host/host-config.ts";
import { hostIdentityInstall } from "../../host-units/gh-wrapper-and-notes/identity-install.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

export const UNKNOWN_COMMAND_EXIT = 2;

/**
 * A `tool` that is only a `src/bin.ts`: it says which checkout it is and exits with 2 for `unknown-command`, as the real one does.
 * @param name the name the stub reports as its checkout, and the directory it is made in
 */
export function stubTool(name: string): string {
  const tool = join(scratch(), name);
  mkdirSync(join(tool, "src"), { recursive: true });
  writeFileSync(join(tool, "src/bin.ts"),
    `const [name, ...rest] = process.argv.slice(2);\nprocess.stdout.write(JSON.stringify({ tool: ${JSON.stringify(name)}, name, rest }) + "\\n");\n`
    + `process.exit(name === "unknown-command" ? ${UNKNOWN_COMMAND_EXIT} : 0);\n`);
  return tool;
}

/** A temporary directory of its own, by its real path, removed when the run ends. */
export function scratch(): string {
  return realpathSync(temporaryDirectory("atomaut-launcher-"));
}

export function installInto(tool: string): { binDir: string, launcher: string, deps: ReturnType<typeof where> } {
  const binDirectory = join(scratch(), "bin");
  const dependencies = where(binDirectory, tool);
  hostIdentityInstall(dependencies as never);
  return { binDir: binDirectory, launcher: join(binDirectory, "atomaut"), deps: dependencies };
}

export function where(binDirectory: string, tool?: string) {
  const root = scratch();
  return { host: hostWith(binDirectory, tool), env: {}, runsFrom: tool, scriptDir: binDirectory, workersDir: join(root, "workers"), leadsDir: join(root, "leads"), out: () => {} };
}

/**
 * The fixture host, with a scratch `binDir` and, when given, a `tool`: everything else the install reads is injected below.
 * The home is a scratch directory: the launcher runs `<home>/tool/current` when the machine has one, and a test must not find the machine's own.
 *
 * @param binDirectory the scratch directory the launcher is installed into
 */
function hostWith(binDirectory: string, tool?: string) {
  return { ...homeHostConfig(), home: scratch(), binDir: binDirectory, ...(tool !== undefined && { tool }) };
}
