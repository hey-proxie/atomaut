
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { hostFilePath } from "../../install/paths.ts";
import { refuseUnknownFlags } from "../../lib/cli-flags.ts";
import { hostMessagingConfig, MessagingConfigRefusal, messagingOffPlace, messagingSiteOf } from "../config.ts";
import type { MessagingSite } from "../config.types.ts";
import { secretFileProblem } from "../providers/secret.ts";
import { MilestonesRefusal, readMilestonesFile } from "../sources/milestones.ts";

type Verdict = { exitCode: number; lines: string[] };

/**
 * Exit 0 is off, or on with every file judged safe; exit 1 is a malformed key, or an unsafe or missing secret file; exit 2 is a flag it does not read.
 * @param argv the arguments after the program's own name
 */
function printCheck(argv: string[]): number {
  refuseUnknownFlags(["--root="], { entry: import.meta.url, argv, command: "atomaut messaging:check" });
  const { exitCode, lines } = runMessagingCheck(checkedPlace(argv));
  process.stdout.write(`${lines.join("\n")}\n`);
  return exitCode;
}

/** Checks the messaging under `root`; `hostPath`, when given, is the host file the command runs on, so that a ticket-only host's messaging is read from it and not from a project. Without it `root` is a project. `home`, `uid` and `exists` are the ports of the secret-file checks. */
export function runMessagingCheck({ root, hostPath, home, uid, exists }: { root: string; hostPath?: string; home?: string; uid?: number; exists?: (path: string) => boolean; }): Verdict {
  const site = hostPath === undefined ? { root, hostPath: "", ticketOnly: false } : messagingSiteOf({ cwd: root, hostPath });
  const config = readConfigOrRefusal(site, home);
  if (config instanceof MessagingConfigRefusal) return { exitCode: 1, lines: [`messaging: MALFORMED -- ${config.message}`] };
  if (!config.enabled) {
    return { exitCode: 0, lines: [`messaging: OFF (${messagingOffPlace(site)}); nothing is constructed and no unit is installed`] };
  }
  return judgeEnabled(config, { uid, exists });
}

function judgeEnabled(config: import("../config.types.ts").MessagingOn, ports: { uid?: number; exists?: (path: string) => boolean; }): Verdict {
  const files = judgeFiles(config, ports);
  const milestones = judgeMilestones(config.milestones);
  const failed = files.failed || milestones.failed;
  const lines = [...files.lines, ...milestones.lines];
  const summary = config.summary === null ? "no daily summary (opt-in, none declared)" : `summary at ${config.summary.at} ${config.summary.timezone}`;
  const header = [`messaging: ON, provider ${config.provider}, ${summary}`];
  return { exitCode: failed ? 1 : 0, lines: [...header, ...lines, "no network call was made"] };
}

function readConfigOrRefusal(site: MessagingSite, home: string | undefined): ReturnType<typeof hostMessagingConfig> | MessagingConfigRefusal {
  try {
    return hostMessagingConfig({ ...site, home });
  } catch (error) {
    if (error instanceof MessagingConfigRefusal) return error;
    throw error;
  }
}

/**
 * The declared milestones, read and validated, and nothing fetched: whether a condition is true is the watcher's question and needs the network.
 * @param path the milestones file, or null when none is declared
 */
function judgeMilestones(path: string | null): { failed: boolean; lines: string[]; } {
  if (path === null) return { failed: false, lines: [] };
  return judgeMilestonesFile(path);
}

function judgeMilestonesFile(path: string): { failed: boolean; lines: string[]; } {
  try {
    const declared = readMilestonesFile(path);
    return { failed: false, lines: [`milestones: ok (${declared.length} declared in ${path})`] };
  } catch (error) {
    if (error instanceof MilestonesRefusal) return { failed: true, lines: [`milestones: REFUSED -- ${error.message}`] };
    throw error;
  }
}

function judgeFiles(config: import("../config.types.ts").MessagingOn, ports: { uid?: number; exists?: (path: string) => boolean; }): Judged {
  const token = judgeTokenFile(config, ports);
  const chairman = judgeChairmanFile(config, ports);
  return { failed: token.failed || chairman.failed, lines: [...token.lines, ...chairman.lines] };
}

type Judged = { failed: boolean; lines: string[]; };

/**
 * A `provider` that declares no `tokenFile` keeps no secret, and that is not a failure; otherwise the file must be the `uid` user's alone. It never reads the secret's content: `secretFileProblem` judges the file's descriptor and stops, so the worst this command can print is a path, a mode and an owner.
 */
function judgeTokenFile({ provider, tokenFile }: import("../config.types.ts").MessagingOn, { uid }: { uid?: number; }): Judged {
  if (tokenFile === null) return { failed: false, lines: [`token file: none (the provider ${provider} keeps no secret)`] };
  const token = secretFileProblem(tokenFile, { uid });
  return { failed: token !== null, lines: [token === null ? `token file: ok (${tokenFile}, mode 0600, owned by the running user)` : `token file: REFUSED -- ${token}`] };
}

/**
 * A `provider` that declares no `chairmanFile` says itself who is speaking; otherwise the file, when it `exists`, must be the `uid` user's alone. A missing file is not a failure: the pairing command writes it, and a check that failed before pairing would be red on the day the feature is first configured.
 */
function judgeChairmanFile({ provider, chairmanFile }: import("../config.types.ts").MessagingOn, { uid, exists = existsSync }: { uid?: number; exists?: (path: string) => boolean; }): Judged {
  if (chairmanFile === null) return { failed: false, lines: [`chairman file: none (the provider ${provider} declares its identity)`] };
  if (!exists(chairmanFile)) return { failed: false, lines: [`chairman file: NOT YET PAIRED (${chairmanFile} is absent; the pairing command writes it)`] };
  const chairman = secretFileProblem(chairmanFile, { uid });
  return { failed: chairman !== null, lines: [chairman === null ? `chairman file: ok (${chairmanFile}, mode 0600, owned by the running user)` : `chairman file: REFUSED -- ${chairman}`] };
}

/** What `argv` asks to check: an explicit `--root=<dir>` names a project and reads its file, and the implicit current directory goes through the host's site rule. */
function checkedPlace(argv: string[]): { root: string; hostPath?: string; } {
  const flag = argv.find((arg) => arg.startsWith("--root="));
  return flag === undefined ? { root: resolve(process.cwd()), hostPath: hostFilePath() } : { root: resolve(flag.slice("--root=".length)) };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = printCheck(process.argv.slice(2));
}
