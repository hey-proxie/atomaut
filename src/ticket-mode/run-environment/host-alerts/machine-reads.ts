// @ts-check
/** The machine's own reads for the host alerts: `/tmp`, this boot's kernel log, the hang settings, the project checkouts and the pruning job's unit prefix. */

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { HANG_CONF_PATH,hangConfigFindings, realHostReads } from "../../../host/hang-settings.ts";
import type { HostReads } from "../../../host/hang-settings.types.ts";
import { DECLARATION_IN_SETTINGS,settingsRootsIn } from "../../../lib/state-files/settings-root.ts";
import { hostFilePath } from "../../jobserver/ticket-state-directory.ts";
import { log } from "../../pool/pool-state.ts";
import { projectCheckoutAlerts } from "../../project-checkout/reading.ts";
import { defaultGit } from "../../worktree-ready/worktree.ts";
import type { HostAlertReads } from "../host-alerts.types.ts";
import { LEGACY_TMP_ROOT } from "../legacy-temporary.ts";
import type { CodedError,DeclaredUnits, HostFilePrimary } from "./machine-reads.types.ts";
import { temporaryWritersIn } from "./temporary-writers.ts";

/** The longest `journalctl` is given: the read runs inside the tick, which waits for it. */
const JOURNAL_CALL_MS = 5000;

/** The machine's reads, `hostPath` being the host file that names the project: `/tmp`'s entries (one `readdir`, as `prune-tmp.ts` counts them) and, while it is over its limit, the prefixes of the entries of the last hour; this boot's kernel log, and the hang settings against the text hang-settings.ts holds. */
export function liveHostAlertReads(hostPath: string = hostFilePath()): HostAlertReads {
  return { unitPrefix: declaredUnitPrefix(hostPath), tmpEntries: async () => {
      const names = await readdir(LEGACY_TMP_ROOT);
      return names.length;
    }, tmpWriters: (since) => temporaryWritersIn(LEGACY_TMP_ROOT, since), softLockupAt: () => softLockupInJournal(), hangSettings: hangDifference, projectCheckouts: () => projectCheckoutAlerts({ hostPath, git: defaultGit }) };
}

/** The pruning job's prefix for the board: what the files say, or none, said in the log, when they cannot be read, since the board must still start. `hostPath` is the host file. */
function declaredUnitPrefix(hostPath: string): string | undefined {
  try {
    return primaryUnitPrefix(hostPath);
  } catch (error) {
    log(`the project's unit prefix could not be read, so the /tmp alert names no pruning job: ${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)}`);
    return undefined;
  }
}

/**
 * The `units.prefix` of the primary project the host file at `hostPath` names, or none when it names no primary (a ticket-only host) or the project has no `units`. READ FROM THE TWO FILES:
 * `host-config.ts` resolves a project when it is imported, which the board must not do.
 */
function primaryUnitPrefix(hostPath: string): string | undefined {
  const hostText = readFileSync(hostPath, "utf8");
  const { primary } = JSON.parse(hostText) as HostFilePrimary;
  const root = settingsRootsIn(hostText).find(({ id }) => id === primary)?.root;
  return root === undefined ? undefined : (JSON.parse(readFileSync(join(root, DECLARATION_IN_SETTINGS), "utf8")) as DeclaredUnits).units?.prefix;
}

/**
 * What the hang settings differ in, as the hang findings of hang-settings.ts word it (with the root command that fixes it); `undefined` when they match or cannot be read (a read that was refused is not a difference). A host
 * with no `90-a11ign-hang.conf` has not been set up for it (a laptop, a CI runner), so it is not drifted; `host:check` still says so on the agents host.
 * @param reads the reads of the host's files, the machine's by default
 */
export function hangDifference(reads: HostReads = realHostReads): string | undefined {
  if (isHangConfigAbsent(reads)) return undefined;
  return hangConfigFindings(reads).find(({ problem }) => problem === "HANG SETTINGS DIFFER")?.detail;
}

function isHangConfigAbsent(reads: HostReads): boolean {
  try {
    reads.readFile(HANG_CONF_PATH);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}

/**
 * `journalctl` (found on `env`'s PATH, so a test puts a stand-in first) over this boot's kernel log for a soft lockup. `journalctl` exits 1 with nothing printed when no line matches: that is "none", while any other failure is an error.
 * @param environment the environment `journalctl` runs in, the process's own unless a test gives one
 */
export function softLockupInJournal(environment: NodeJS.ProcessEnv = process.env): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    execFile("journalctl", ["-k", "-b", "--grep", "soft lockup", "-q", "--no-pager", "-o", "short-unix"], { timeout: JOURNAL_CALL_MS, encoding: "utf8", env: environment }, (error, stdout, stderr) => {
      const code = (error as CodedError | null)?.code;
      if (isCleanExit(error, code, stderr)) resolve(firstLogTime(stdout));
      else reject(error);
    });
  });
}

/**
 * Whether `journalctl` exited clean: no error at all, or exit 1 with nothing printed, which is "no line
 * matched" rather than a failure.
 * @param error the error the call gave, when it gave one
 * @param code the error's exit code, when it had one
 * @param stderr what the call printed on standard error
 * @returns whether the call exited clean
 */
function isCleanExit(error: unknown, code: unknown, stderr: string): boolean {
  return error === null || (code === 1 && stderr.trim() === "");
}

/**
 * The first time in `journalctl -o short-unix` output (`1792941622.123456 host kernel: ...`), in ms, or `undefined` for output with no line. PURE.
 * @param output what `journalctl` printed
 */
export function firstLogTime(output: string): number | undefined {
  const seconds = /^(\d+(?:\.\d+)?)\s/m.exec(output)?.[1];
  return seconds === undefined ? undefined : Math.round(Number(seconds) * 1000);
}
