/**
 * The two refusals a pane must pass before it exists: its host declaration and its engineer brief, both files the pane is sent to read.
 */
import { statSync } from "node:fs";
import { HOST_CONFIG_ENV } from "../../host/host-config.ts";
import { engineerBriefAbsolute } from "../../ticket-mode/seat-prompt/delivered-text.ts";
import type { PathTest } from "./spawn-preconditions.types.ts";

/**
 * Why a pane started now would be sent to read a brief that is not there, or `null` (#869, `ceo`'s addition 2 on #850). The pane is
 * told to read {@link engineerBriefAbsolute} before anything else; a path that is not a file leaves it idle on a read that
 * cannot succeed, so the spawn is refused before the claim, with the path named.
 * @param [isFile] a parameter so a test can hand it a fixture; a DIRECTORY at the path is not a brief, as it is not a host declaration ({@link whyNoHost})
 */
export function whyNoBrief(isFile: PathTest = isRegularFile): string | null {
  const brief = engineerBriefAbsolute();
  return isFile(brief) ? null : `the engineer brief is not at ${brief}`;
}

/**
 * Why a pane started now could not declare, or `null` (#850, `ceo`'s addition 1): its environment names a host declaration that is
 * not a file. A PANE THAT CANNOT DECLARE IS WORSE THAN NONE: it sits idle on a refusal nobody reads, so the spawn is refused before
 * the claim, with the value named. An environment that names none is not this refusal: the gate's own never lacks one
 * ({@link spawnEnvironment} resolves {@link hostConfigPath}, which falls back to the declaration in the checkout the tool runs from),
 * and a caller that built its own has decided something, as an `override` does.
 * @param environment the pane's environment, which names the host declaration
 * @param [isFile] a parameter so a test can hand it a fixture; a DIRECTORY is not a file (`existsSync` says it is, and `readHostConfig` cannot read it)
 */
export function whyNoHost(environment: Record<string, string>, isFile: PathTest = isRegularFile): string | null {
  const host = environment[HOST_CONFIG_ENV];
  if (host === undefined) return null;
  if (host === "" || !isFile(host)) return `${HOST_CONFIG_ENV} names ${JSON.stringify(host)}, which is not a file, so the pane could not run \`worker:state\` or \`pr:open\``;
  return null;
}

/** Is `path` a regular file (a symlink to one counts); a path that cannot be read is not. */
export function isRegularFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}
