/**
 * This machine's reads for the items of failed units (HEY-330).
 * @module
 */
import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";

import { procPortHost } from "../../install/terminal-holder/proc-host.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { stateCall } from "../board-routes/host-route.ts";
import { log } from "../pool/pool-state.ts";
import { liveHostAlertReads } from "../run-environment/host-alerts/machine-reads.ts";
import { UNIT_FAILED_MESSAGE_ID } from "./gone-units.ts";
import type { UnitsDownSeams } from "./own-host.types.ts";

const JOURNAL_MS = 10_000;

/** The seams of this machine. The project's unit prefix is read from the two files, since the board must not import what resolves a project. */
export function liveUnitsDownSeams(): UnitsDownSeams {
  return {
    host: hostname(), platform: process.platform, uid: process.getuid?.() ?? -1, installedDir: join(homedir(), ".config", "systemd", "user"),
    prefix: liveHostAlertReads().unitPrefix ?? "", systemctl: (arguments_) => stateCall("systemctl", arguments_), journal, read, failures: (sinceMs) => failedSince(sinceMs, realExecAsync), portHost: procPortHost(), say: log,
  };
}

/** The newest entry the process of `unit` wrote; `_SYSTEMD_USER_UNIT` leaves out what systemd says about it. */
async function journal(unit: string): Promise<string> {
  const arguments_ = ["--user", `_SYSTEMD_USER_UNIT=${unit}`, "-n", "1", "-o", "cat", "--quiet", "--no-pager"];
  const { status, stdout, stderr } = await realExecAsync("journalctl", arguments_, { timeoutMs: JOURNAL_MS });
  if (status !== 0) throw new Error(stderr.trim());
  return stdout;
}

/**
 * The journal's entries for the user units systemd marked failed since `sinceMs`. THROWS when `journalctl` does not answer: an unread journal must not read as one with no failure.
 * @param sinceMs how far back to read
 * @param run what starts `journalctl`
 */
export async function failedSince(sinceMs: number, run: typeof realExecAsync): Promise<string> {
  const arguments_ = ["--user", `MESSAGE_ID=${UNIT_FAILED_MESSAGE_ID}`, `--since=@${Math.floor(sinceMs / 1000)}`, "-o", "json", "--output-fields=USER_UNIT", "--quiet", "--no-pager"];
  const { status, stdout, stderr } = await run("journalctl", arguments_, { timeoutMs: JOURNAL_MS });
  if (status !== 0) throw new Error(`journalctl exited ${status}: ${stderr.trim()}`);
  return stdout;
}

function read(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
