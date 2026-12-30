/** The tick's re-render of a `gh` wrapper whose identity block is not the declared one. */

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { homeHostConfig } from "../../host/host-config.ts";
import type { CodeHostWrapper } from "../../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import type { LineReporter, LineReporterOption, RerenderGhWrapperOptions } from "../gh-wrapper-and-notes.types.ts";
import { wrapperFile, wrapperOf } from "../host-drift-findings-and-notes/identity-files-findings.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import { type HostConfig, textOf } from "../shipped-unit-texts-and-declarations.ts";
import { writeGhWrapper } from "./wrapper-write.ts";

/**
 * THE TICK'S TURN AT IT, as `host:check --json` notes: `[]` when nothing was written. A render that REFUSES (a `host.json` the tool cannot read, a template with a placeholder no value
 * fills) is said as a note and never thrown, because the gate reads this process and an exception here would make every tick report the host as unaskable.
 * A declared app role that is not in effect is the one drift whose cost is silent, so the tick mends that one file and restarts nothing for it.
 * @param given the tick's re-render inputs
 * @param given.err writes each note line, stderr by default
 * @returns the findings
 */
export function tickRerenderGhWrapper({ err: reportLine = (line) => process.stderr.write(line), ...dependencies }: Parameters<typeof rerenderGhWrapper>[0] & LineReporterOption = {}): Finding[] {
  try {
    return rerenderFindings(rerenderGhWrapper(dependencies), reportLine);
  } catch (error) {
    reportLine(`could not re-render the gh wrapper: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}\n`);
    return [];
  }
}

function rerenderFindings(target: string | null, reportLine: LineReporter): Finding[] {
  if (target === null) return [];
  reportLine(`re-rendered ${target}: its identity block was not the one host.json declares (agent-org#790)\n`);
  return [{ unit: target, problem: "RE-RENDERED -- ITS IDENTITY DID NOT MATCH host.json",
    detail: "the installed `gh` carried a `github.identity` block other than the declared one, so this tick wrote it again from the shipped template (the same render `host:install` does "
      + "for this file) and touched no other file. Not a failure: it is what lets a merged switch take effect without anybody re-running `host:install`." }];
}

/**
 * Re-render `~/.local/bin/gh` when its identity block is not the one `host.json` declares, and say whether it did. The WHOLE wrapper is written, as `host:install` writes it (a half-patched
 * file is a wrapper nobody reviewed), but only when the identity block differs: any other divergence is still `host:check`'s to report and `host:install`'s to fix, so a release
 * that changed an unrelated line of the template does not have every tick racing to write it.
 *
 * NOT WRITTEN, each for its own reason: no wrapper installed (that is `NOT INSTALLED`, and a tick has no business creating the file every agent's PATH resolves); a shipped copy or a
 * template that cannot be rendered (`hostIdentityDrift` says `SHIPPED COPY UNREADABLE`, and an empty `gh` on every PATH is worse than a stale one); a wrapper with no identity block
 * on a host that declares no app (the two behave the same, so there is nothing to take effect). The wrapper says which of these an installed copy is (`identityStale`).
 * The tick never passes `allowNoApps`, so a refused write throws, and `tickRerenderGhWrapper` says it as a note.
 * @param deps where the wrapper is, and the host, reader and file system calls it is written with
 * @param deps.mkdir creates the directory the wrapper is in
 * @param deps.write writes the temp file
 * @param deps.chmod sets the mode on the temp file
 * @param deps.rename moves the temp file over the wrapper
 * @param deps.runsFrom the folder of the tool this process runs from
 * @returns the path it wrote, or `null` when it wrote nothing
 */
export function rerenderGhWrapper({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, runsFrom, ...where }: RerenderGhWrapperOptions = {}): string | null {
  const wrapper = wrapperOf(where);
  if (wrapper === null) return null;
  const { read = readFileSync } = where;
  const host = where.host ?? homeHostConfig();
  const { target, mode, expected } = wrapperFile(wrapper, { ...where, host });
  if ((expected === null) || !isIdentityStale(wrapper, host, textOf(target, read))) return null;
  writeGhWrapper({ target, mode, text: expected, host, mkdir, write, chmod, rename, read, wrapper, runsFrom });
  return target;
}

function isIdentityStale(wrapper: CodeHostWrapper, host: Readonly<HostConfig>, installed: string | null): boolean {
  return installed !== null && wrapper.identityStale(wrapperInputsOf(host), installed);
}
