/** Test support: a host of temp directories with the tmp-prune pair to install and no `node` under it, for the unit and end-to-end tests of the units' node. */
import { PROJECT_ROOT } from "../../packaging/host-units-project.ts";

import { copyFileSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { parseHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { execCommands, SHIPPED_DIR } from "../shipped-unit-texts-and-declarations.ts";
import type { BareHostOptions } from "./unit-node.types.ts";

const UNITS = { prefix: "a11ign-", boardReportWorkflow: "board-report.yml", own: [] as string[] };
export const SERVICE = "a11ign-tmp-prune.service";

/** A host of temp directories with the tmp-prune pair to install and no `node` anywhere under it; `binDir` declares one outside the home. */
export function bareHost({ binDir }: BareHostOptions = {}) {
  const home = realpathSync(temporaryDirectory("unit-node-"));
  const [shippedDirectory, installedDirectory] = [join(home, "host"), join(home, ".config/systemd/user")];
  mkdirSync(shippedDirectory, { recursive: true });
  for (const template of ["tmp-prune.service.in", "tmp-prune.timer.in"]) copyFileSync(join(SHIPPED_DIR, template), join(shippedDirectory, template));
  const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
  const host = parseHostConfig(JSON.stringify({ ...declared, home, binDir: binDir ?? join(home, ".local/bin") }), "unit-node test host.json");
  const said: string[] = [];
  const dependencies = { shippedDir: shippedDirectory, installedDir: installedDirectory, host, units: UNITS, projectUnitsDir: "", declaredKeys: new Set<string>(), git: () => "", systemctl: () => "", out: (line: string) => { said.push(line); } };
  return { home, host, deps: dependencies, said, node: join(home, ".local/bin/node") };
}

/**
 * What systemd would start for the janitor installed under `installedDir`, with `home` as its `%h`.
 * @param home the directory `%h` stands for
 * @param installedDirectory the directory the janitor's unit is installed in
 */
export const janitorsNode = (home: string, installedDirectory: string): string =>
  execCommands(readFileSync(join(installedDirectory, SERVICE), "utf8"))[0].split(" ", 1)[0].replace("%h", () => home);
