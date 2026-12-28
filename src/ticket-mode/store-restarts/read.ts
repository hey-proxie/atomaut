// @ts-check
/** The two reads of the store-restarts source (HEY-511), and the live programs they run. Neither needs a privilege the board's user does not have. */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { oneLine } from "../../lib/text/level-line.ts";
import { log } from "../pool/pool-state.ts";
import type { KernelLine, KernelRead, ProgramFailure, StoreContainer, StoreRestartSeams } from "./store-restarts.types.ts";

/** The Compose project of the store: the installer's `PROJECT`, not imported since the installer is not the board's to load. */
export const PROJECT_LABEL = "com.docker.compose.project=atomaut-monitoring";
const TIMEOUT_MS = 5000;
const MAX_BYTES = 8 * 1024 * 1024;
const INSPECT_FORMAT = "{{.Id}} {{.Name}} {{.RestartCount}} {{.State.OOMKilled}} {{.HostConfig.Memory}}";

export const liveSeams: StoreRestartSeams = {
  composeFile: join(homedir(), ".local/share/atomaut-monitoring/compose.yaml"),
  docker: (commandArguments) => new Promise((resolve, reject) => {
    execFile("docker", [...commandArguments], { encoding: "utf8", timeout: TIMEOUT_MS }, (error, stdout, stderr) => {
      if (error === null) resolve(stdout);
      else reject(new Error(stderr.trim() || error.message, { cause: error }));
    });
  }),
  journal: (commandArguments) => new Promise((resolve, reject) => {
    execFile("journalctl", [...commandArguments], { encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: MAX_BYTES }, (error, stdout, stderr) => {
      try {
        resolve(journalAnswer(error, stdout, stderr));
      } catch (error_) {
        reject(error_);
      }
    });
  }),
  say: log,
};

/**
 * The lines `journalctl` gave. With `--grep` it exits 1, saying nothing, when no line matches; a user who may not read the kernel's lines is told so on the error stream and given none, which THROWS. PURE.
 * @param error how the program failed, or null
 * @param stdout what it printed
 * @param stderr what it said on the error stream
 */
export function journalAnswer(error: ProgramFailure | null, stdout: string, stderr: string): string {
  if (stdout !== "" && error === null) return stdout;
  const said = stderr.trim();
  if (said !== "") throw new Error(said);
  if (error !== null && error.code !== 1) throw error;
  return "";
}

/** Every container of the store, the stopped ones too, as `docker` says them. */
export async function containersOf({ docker }: StoreRestartSeams): Promise<StoreContainer[]> {
  const ids = linesOf(await docker(["ps", "--all", "--quiet", "--no-trunc", "--filter", `label=${PROJECT_LABEL}`]));
  if (ids.length === 0) return [];
  return linesOf(await docker(["inspect", "--format", INSPECT_FORMAT, ...ids])).map((line) => {
    const [id = "", name = "", restarts = "", oomKilled = "", limit = ""] = line.split(" ", 5);
    return { id, name: name.replace(/^\//, ""), restarts: Number(restarts), oomKilled: oomKilled === "true", limitBytes: Number(limit) };
  });
}

/** The kernel's `oom-kill:` lines since `from` (ms) as `journal` gives them, or why they could not be read. */
export async function kernelLinesSince({ journal }: StoreRestartSeams, from: number): Promise<KernelRead> {
  try {
    const text = await journal(["-k", "--output=json", "--no-pager", "--grep", "oom-kill:", `--since=@${Math.floor(from / 1000)}`]);
    return { lines: linesOf(text).filter((line) => line.startsWith("{")).map(kernelLineOf) };
  } catch (error) {
    return { unread: oneLine(messageOf(error)).slice(0, 160) };
  }
}

function kernelLineOf(line: string): KernelLine {
  const { __REALTIME_TIMESTAMP: microseconds, MESSAGE: message } = JSON.parse(line) as Record<string, unknown>;
  return { at: Number(microseconds) / 1000, message: String(message) };
}

const linesOf = (text: string): string[] => text.split("\n").filter((line) => line !== "");
