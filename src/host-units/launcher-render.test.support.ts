/** What `launcher-render.test.ts` and `launcher-render.e2e.test.ts` both use. */
import "../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";

export const { shippedScriptText } = await import("./shipped-unit-texts-and-declarations.ts");

export const { homeHostConfig } = await import("../host/host-config.ts");

/**
 * An installed tool under `<agentOrgHome>/tool`, whose `current` is `versions/v0.306.0` (A11-586 tests the launcher's home and host file below).
 * @param agentOrgHome the home to install into
 * @returns the `current` link
 */
export function installTool(agentOrgHome: string): string {
  const version = join(agentOrgHome, "tool", "versions", "v0.306.0");
  mkdirSync(join(version, "src"), { recursive: true });
  writeFileSync(join(version, "src", "bin.ts"), "");
  const current = join(agentOrgHome, "tool", "current");
  symlinkSync("versions/v0.306.0", current);
  return current;
}

/** The launcher for a host whose agent-org home is `agentOrgHome` (named by `ATOMAUT_HOME`, as an org host that is not at `~/.atomaut` does). */
export const renderedIn = (agentOrgHome: string): string => {
  const text = shippedScriptText("atomaut", { host: { ...homeHostConfig(), home: temporaryDirectory("launcher-render-home-"), tool: "/checkout" }, env: { ATOMAUT_HOME: agentOrgHome } } as never);
  assert.ok(text !== null, "the launcher is rendered");
  return text;
};
