// @ts-check
/**
 * THE `host file tool` ROW (HEY-400): a `tool` that is not the installed version fails, with both versions and the command that mends it.
 */
import { realpathSync } from "node:fs";

import { judgeHostTool } from "../../tool-copy/host-tool.ts";
import type { HostTool } from "../../tool-copy/host-tool.types.ts";
import { installedToolLink } from "../../tool-copy/tool-versions.ts";
import { toolDirectory as toolDirectory } from "../../tool-copy/tool-versions.ts";
import { toolRepair } from "../atomaut-repairs.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { failed, ok, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { hostText, textOrNull } from "./host-file-rows.ts";

const NAME = "host file tool";
const FIX = "run `atomaut tool:check --fix`, which sets `tool` to the link and rewrites the gh wrapper, and nothing else";

/**
 * The row for this machine, with its repair; no row when the host file cannot be read or parsed, which the `host file` row says.
 * @param dependencies the doctor's readings
 */
export function hostToolChecks(dependencies: DoctorDependencies): Check[] {
  const host = parsedOrNull(hostText(dependencies));
  const reads = { readFile: (path: string) => textOrNull(dependencies, path) ?? "", realpath: dependencies.realpath ?? realpathSync };
  const installed = installedToolLink(toolDirectory(dependencies.env, dependencies.home));
  const check = hostToolCheck(judgeHostTool(host, installed, reads));
  return check === null ? [] : [withRepair(check, toolRepair(dependencies, ["tool:check", "--fix"]))];
}

/**
 * The row for a judged `tool`, or none for a host file that names no `tool`.
 * @param judged where `tool` stands against the installed link
 */
export function hostToolCheck(judged: HostTool): Check | null {
  if (judged.kind === "unnamed") return null;
  if (judged.kind === "no-link") return ok(NAME, `this host has no installed version, so \`tool\` (${judged.tool}) has none to differ from`);
  if (judged.kind === "link") return ok(NAME, `\`tool\` is the installed version's link, ${judged.link}`);
  const own = judged.toolVersion === null ? "whose version cannot be read" : `which is ${judged.toolVersion}`;
  return failed(NAME, `host.json's \`tool\` is ${judged.tool}, ${own}, and the installed version is ${judged.linkVersion ?? "a version that cannot be read"} at ${judged.link}: the gh wrapper mints App tokens with the copy \`tool\` names`, FIX);
}

function parsedOrNull(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}
