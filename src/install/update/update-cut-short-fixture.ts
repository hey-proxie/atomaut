/**
 * module: the host of 2026-12-19 (HEY-280), for the tests of what its auto-update left behind.
 *
 * That update ran in `agent-org-auto-update.service`, renamed herdr, the instance, the ui and the terminal, stopped its own timer and then its own service, and died. The host kept both old watchdog units, its
 * folders under their old names, a host file and a launcher that name them, and a status file from the update before.
 *
 * `migrate` RUNS THE MIGRATION AS A REAL PROCESS, the program an update runs (`update-units.ts`), and `systemctl` is a stand-in script first on its `PATH` (`update-cut-short-in-process.test.support.ts` calls the same program's `main` without one). The script ends the process that called it when it is told to stop
 * the unit that process runs in, as systemd does, and can end it after any call, to cut the rename short there.
 */
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { byText } from "../../lib/text/by-text.ts";
import { RUN_ROOT_ENV } from "../../test-host/private-temporary.ts";
import { launcherText } from "../shell-command/launcher.ts";
import type { Put, Ran, Units } from "./update-cut-short-fixture.types.ts";

const PROGRAM = fileURLToPath(new URL("../update-units.ts", import.meta.url));
const OWN_UNIT = "agent-org-auto-update.service";
/** The queue file under the old name of the state directory. */
const QUEUE = ".local/state/agent-org/tickets/queue.json";
/** The release the host was left at, and the one before it, which shipped the command under its old name. */
export const LEFT_AT = "v0.423.3";
export const SHIPPED_OLD_COMMAND = "v0.423.0";

/** The stand-in for systemd: it records each call, keeps which units are active as files, and ends its caller when it stops the unit the caller runs in, or after the call the file `cut-after` names. */
const SERVICE_MANAGER = `#!/bin/sh
here=$(dirname "$0")
echo "$*" >> "$here/calls"
for unit; do :; done
case "$2" in
  is-active) if [ -e "$here/active/$unit" ]; then echo active; else echo inactive; exit 3; fi ;;
  start|restart) : > "$here/active/$unit" ;;
  stop) rm -f "$here/active/$unit"; if [ "$unit" = "${OWN_UNIT}" ]; then kill -TERM "$PPID"; fi ;;
esac
if [ "$unit" = atomaut-instance.service ] && [ "$2" = restart ]; then
  if [ -e "$HOME/.local/state/atomaut/tickets/queue.json" ]; then echo found > "$here/queue-at-start"; else echo missing > "$here/queue-at-start"; fi
fi
if [ -e "$here/cut-after" ] && [ "$(wc -l < "$here/calls")" -ge "$(cat "$here/cut-after")" ]; then kill -KILL "$PPID"; fi
exit 0
`;


export type OldHost = ReturnType<typeof hostWithUnits>;

/** The host as the update of 2026-12-19 left it. */
export function cutShortHost(): OldHost {
  return hostWithUnits({
    stopped: [OWN_UNIT, "agent-org-watchdog.service"],
    active: ["agent-org-watchdog.timer", "atomaut-herdr.service", "atomaut-instance.service", "atomaut-ui.service", "atomaut-terminal.service"],
  });
}

/** The host as it was before any unit took its new name, with the auto-update that is about to run in its own old unit. */
export function oldNamedHost(): OldHost {
  return hostWithUnits({
    stopped: ["agent-org-watchdog.service"],
    active: ["agent-org-herdr.service", "agent-org-instance.service", "agent-org-ui.service", "agent-org-auto-update.timer", OWN_UNIT, "agent-org-watchdog.timer"],
  });
}


/** A host with its folders under their old names and these `units` on disk: what a test does to it, and what it reads of it. */
function hostWithUnits(units: Units) {
  const home = temporaryDirectory("update-cut-short-");
  const at = (...path: string[]) => join(home, ...path);
  const put = putIn(home);
  layToolHome(join(home, ".agent-org"), put);
  layState(put);
  layServiceManager(put, units, at("stand-in"));
  return { home, at, put, ...actionsOn(home, put), ...readingsOf(home) };
}


const putIn = (home: string): Put => (path, text, mode = 0o644) => {
  mkdirSync(dirname(join(home, path)), { recursive: true });
  writeFileSync(join(home, path), text, { mode });
};

/** What a test does to the host at `home`, writing through `put`: run the migration, cut it short after a call, and put a run on its queue. */
function actionsOn(home: string, put: Put) {
  const old = join(home, ".agent-org");
  const environment = { HOME: home, PATH: `${join(home, "stand-in")}:/usr/bin:/bin`, ATOMAUT_HOME: old, ATOMAUT_HOST: join(old, "host.json"), [RUN_ROOT_ENV]: process.env[RUN_ROOT_ENV] };
  const from = join(old, "tool", "versions", LEFT_AT);
  return {
    from, environment,
    migrate: (over: NodeJS.ProcessEnv = {}) => migrateAsUpdateDoes(from, { ...environment, ...over }),
    cutAfter: (calls: number | null) => put("stand-in/cut-after", String(calls === null ? Number.MAX_SAFE_INTEGER : calls)),
    queueWith: (entry: Record<string, unknown>) => put(QUEUE, JSON.stringify({ entries: [{ ticket: { key: "HEY-1" }, repos: [], queuedAt: 0, ...entry }] })),
  };
}

/** What a test reads of the host at `home`. */
function readingsOf(home: string) {
  const read = (path: string) => readFileSync(join(home, path), "utf8");
  return {
    read,
    calls: () => read("stand-in/calls").trimEnd().split("\n"),
    unitFiles: () => readdirSync(join(home, ".config", "systemd", "user")).filter((name) => /\.(service|timer)$/.test(name)).toSorted(byText),
    activeUnits: () => readdirSync(join(home, "stand-in", "active")).toSorted(byText),
    hostFile: () => JSON.parse(read(".atomaut/host.json")) as Record<string, unknown>,
    isLink: (path: string) => lstatSync(join(home, path)).isSymbolicLink(),
  };
}

/** The tool home `old`, with the host file that names it, the status the update before left, and both launchers, laid through `put`. */
function layToolHome(old: string, put: Put): void {
  put(".agent-org/worker-notes.md", "work\n");
  put(".agent-org/review-notes.md", "review\n");
  put(".agent-org/projects/atomaut/project.json", "{}\n");
  put(`.agent-org/tool/versions/${LEFT_AT}/src/bin.ts`, "");
  put(`.agent-org/tool/versions/${SHIPPED_OLD_COMMAND}/host/agent-org`, "");
  put(".agent-org/host-file", `${join(old, "host.json")}\n`);
  put(".agent-org/update-status.json", JSON.stringify({ checkedAt: "2026-12-19T15:20:31.000Z", channel: "release", installed: "v0.423.2", latest: "v0.423.2", latestSince: "2026-12-19T13:00:00Z" }));
  put(".agent-org/host.json", `${JSON.stringify(hostFileOf(old), null, 2)}\n`, 0o600);
  const launcher = launcherText({ agentOrgHome: old, current: join(old, "tool", "current") });
  for (const name of ["agent-org", "atomaut"]) put(`.local/bin/${name}`, launcher, 0o755);
}

/** Both state directories, with an empty queue in the ticket-mode one, laid through `put`. */
function layState(put: Put): void {
  put(QUEUE, JSON.stringify({ entries: [] }));
  put(".cache/a11ign/marker", "cache");
}

/** The host file of 2026-12-19, for the tool home `old`: the four paths the move of 2026-12-22 left, and two that only look like them. */
const hostFileOf = (old: string) => ({
  clones: { atomaut: "/srv/repos/atomaut" },
  tickets: { herdrSession: "hey-280-fixture", brief: join(old, "worker-notes.md"), review: join(old, "review-notes.md") },
  projects: [{ id: "atomaut", settings: join(old, "projects", "atomaut") }],
  tool: join(old, "tool", "current"),
  notes: { ownFolder: "/srv/repos/atomaut/.agent-org/project.json", lookAlike: `${old}s/host.json` },
});

/** The stand-in service manager in `bin`, which the units' `PATH` names as a person's shell did, and the files of `units`, laid through `put`. */
function layServiceManager(put: Put, units: Units, bin: string): void {
  const { active, stopped } = units;
  put("stand-in/systemctl", SERVICE_MANAGER, 0o755);
  put("stand-in/herdr", "", 0o755);
  put("stand-in/active/.keep", "");
  for (const unit of [...active, ...stopped]) put(`.config/systemd/user/${unit}`, unit.endsWith(".timer") ? "[Timer]\n" : `[Service]\nEnvironment="PATH=${bin}:/usr/bin"\n`);
  for (const unit of active) put(`stand-in/active/${unit}`, "");
}

/**
 * Run the program an update from `from` runs, in `environment`, and say how it ended.
 * @param from the tool version the program is run from
 * @param environment the environment the program runs in
 */
const migrateAsUpdateDoes = (from: string, environment: NodeJS.ProcessEnv): Promise<Ran> => new Promise((resolve) => {
  const child = execFile(process.execPath, ["--no-warnings", PROGRAM, "--from", from], { env: environment, encoding: "utf8" }, (_failed, stdout, stderr) => {
    resolve({ code: child.exitCode, signal: child.signalCode, stdout, stderr });
  });
});
