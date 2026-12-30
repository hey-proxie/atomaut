/** The plugin a place stops naming, for the CLI to release. */

import type { Catalog } from "../../manifest.types.ts";
import { blockSettings, pluginNamed } from "../../registry.ts";
import type { Plan, Target } from "../manage.types.ts";
import { heldSettings } from "./target.ts";

/**
 * The plugin the place leaves when it stops naming it, with the settings it has, or nothing when it was not the enabled one.
 * The CLI releases it while it is still the enabled one, before the file is written, and a release that cannot refuses the change.
 * @param target the plugin the place names, the place and the report as the reader found it
 * @param catalog the plugins the registry holds
 */
export function leavingOf(target: Target, catalog: Catalog): Plan["leaves"] {
  const { report } = target;
  const outgoing = report.provider === "none" ? undefined : pluginNamed(catalog, report.provider);
  if (outgoing === undefined || !report.enabled || outgoing.where !== "bundled") return undefined;
  return { plugin: outgoing, settings: Object.fromEntries(heldSettings(report).filter(([name]) => blockSettings(outgoing).includes(name))) };
}
