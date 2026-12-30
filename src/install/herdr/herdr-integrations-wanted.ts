/**
 * Which of herdr's integrations this host wants (HEY-341): `claude` and `codex` always, `opencode` only where opencode is, since herdr refuses its install on a host that has none. The update, onboard and
 * doctor all ask here, so none of them asks for an integration another leaves out.
 * @module
 */
import { delimiter, isAbsolute, join } from "node:path";

import { HERDR_INTEGRATIONS, type HerdrIntegration } from "../herdr-upkeep/integrations.ts";
import type { OpencodeHost } from "./herdr-integrations-wanted.types.ts";

/** The integrations of `HERDR_INTEGRATIONS` that `host` wants. PURE. */
export const wantedIntegrations = (host: OpencodeHost): readonly HerdrIntegration[] => HERDR_INTEGRATIONS.filter((name) => name !== "opencode" || hasOpencode(host));

/**
 * Whether the host has opencode: an `opencode` program is on the PATH of `env`, or `exists` finds its config directory, under `env` or under `home`. `~/.opencode` is no sign: atomaut keeps its own `claude`
 * wrapper in it. PURE.
 */
function hasOpencode({ env, home, exists }: OpencodeHost): boolean {
  const xdg = env.XDG_CONFIG_HOME;
  const config = join(xdg !== undefined && isAbsolute(xdg) ? xdg : join(home, ".config"), "opencode");
  const programs = (env.PATH ?? "").split(delimiter).filter((directory) => directory !== "").map((directory) => join(directory, "opencode"));
  return [config, ...programs].some(exists);
}
