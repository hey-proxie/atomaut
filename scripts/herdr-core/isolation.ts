/** Case 1: the core runs in its own folders, and the host is as it was. */
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import path from "node:path";

import { verdict } from "./bench.ts";
import type { Verdict } from "./index.types.ts";
import { processParts } from "./processes.ts";
import type { ScratchCore } from "./scratch.ts";

const OWN_FOLDERS = ["HOME", "XDG_RUNTIME_DIR", "XDG_STATE_HOME", "XDG_CONFIG_HOME"];


/** The folders of `core`'s own that the process `pid` does not run with. */
export function strayFolders(core: ScratchCore, pid: number): string[] {
  const running = new Set(processParts(pid, "environ"));
  return OWN_FOLDERS.filter((name) => !running.has(`${name}=${core.environment[name]}`));
}

/** Judge the core's `stray` folders, and the host now against what it was `before`. */
export function isolation(stray: string[], before: Record<string, string>): Verdict {
  const after = hostState();
  const changed = Object.keys(before).filter((key) => before[key] !== after[key]);
  const own = stray.length === 0 ? "the core runs with the scratch HOME and XDG folders" : `the core does not have its own ${stray.join(", ")}`;
  const host = changed.length === 0 ? "the user's hc folders, hc-* units and lingering are as they were" : `changed on the host: ${changed.join(", ")}`;
  const isIsolated = stray.length === 0 && changed.length === 0;
  return verdict(isIsolated ? "ok" : "stops us", `${own}; ${host}`);
}

/** What an `hc` started the ordinary way would have changed. */
export function hostState(): Record<string, string> {
  const { username, uid } = userInfo();
  return {
    "~/.local/state/herdr-core": stamp(path.join(homedir(), ".local/state/herdr-core")),
    "~/.config/herdr-core": stamp(path.join(homedir(), ".config/herdr-core")),
    [`/run/user/${uid}/herdr-core`]: stamp(`/run/user/${uid}/herdr-core`),
    "hc-* user units": userUnits(),
    lingering: String(existsSync(`/var/lib/systemd/linger/${username}`)),
  };
}

function stamp(folder: string): string {
  return existsSync(folder) ? String(statSync(folder).mtimeMs) : "absent";
}

function userUnits(): string {
  try {
    return listed("list-units") + listed("list-unit-files");
  } catch {
    return "no user manager";
  }
}

function listed(verb: string): string {
  return execFileSync("systemctl", ["--user", verb, "--all", "--no-legend", "--plain", "hc*"], { encoding: "utf8" });
}
