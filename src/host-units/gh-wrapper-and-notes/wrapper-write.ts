/** The one writer of the `gh` routing wrapper, and the refusals it writes nothing on. */

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { hostConfigPath, HostConfigRefusalError } from "../../host/host-config.ts";
import { TOOL_ROOT } from "../../install/paths.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import type { GhWrapperWriteOptions } from "../gh-wrapper-and-notes.types.ts";
import { requiredWrapper } from "../host-drift-findings-and-notes/identity-files-findings.ts";
import { writeOwnedFile } from "../owned-file-write.ts";
import { textOf } from "../shipped-unit-texts-and-declarations.ts";
import { wrapperToolRefusal } from "../wrapper-tool-rule.ts";

/**
 * THE ONE WRITER OF `gh`: write the routing wrapper `text` to `target`, ATOMICALLY, or refuse and write nothing. Every path that puts this file on the host goes through here.
 * First, core's own rule: the tool the host file names must be the one this process runs from (`wrapperToolRefusal`, HEY-428).
 * Then the wrapper of the activated code host says whether the write may happen (`refusal`: the text names no App
 * while `host` declares `github-apps` roles, would drop the Apps the installed copy names unless `allowNoApps`, runs its minter from a temporary directory, or, in a test run, is inside the real home's bin
 * directory). A test run may not write the real home's bin directory at all (`ATOMAUT_UNDER_TEST`, set by the rstest config).
 * A refusal is a `HostConfigRefusalError` and never a partial write. The tick turns it into a note, and the instance's start-up and `doctor` say it.
 * @param options what to write and where, and the file system calls that write it
 * @param options.target the path of the `gh` wrapper
 * @param options.mode the file mode
 * @param options.text the routing wrapper's text
 * @param options.host the host declaration the text is rendered from
 * @param options.allowNoApps lets a wrapper that names no App be written
 * @param options.under flags a test run, which may not write under the real home's bin directory
 * @param options.realBin the real home's bin directory, for the test-run check
 * @param options.wrapper the activated code host's wrapper, which decides the refusal
 * @param options.mkdir creates the directory the wrapper is in
 * @param options.write writes the temp file
 * @param options.chmod sets the mode on the temp file
 * @param options.rename moves the temp file over the target
 * @param options.read reads the installed wrapper
 * @param options.hostFile the file that declares `host`, which the tool refusal names
 * @param options.runsFrom the folder of the tool this process runs from
 */
export function writeGhWrapper({ target, mode, text, host, allowNoApps = false, under, realBin, wrapper = requiredWrapper(),
  mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync, rename = renameSync, read = readFileSync, hostFile = hostConfigPath(), runsFrom = TOOL_ROOT }: GhWrapperWriteOptions): void {
  const otherTool = wrapperToolRefusal({ host, hostFile, target, runsFrom });
  if (otherTool !== null) throw otherTool;
  const refusal = wrapper.refusal({ inputs: wrapperInputsOf(host), target, text, installed: textOf(target, read), allowNoApps, ...(under !== undefined && { under }), ...(realBin !== undefined && { realBin }) });
  if (refusal !== null) throw new HostConfigRefusalError("gh", `${refusal}, so ${target} is not written`, { source: target });
  writeOwnedFile({ target, mode, text, mkdir, write, chmod, rename });
}
