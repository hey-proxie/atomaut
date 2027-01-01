/**
 * The throwaway run's folder layout, and the two services it starts and stops, for the update check in `board-update-check.ts`. Every path comes from the run's folder alone, so a child process finds the same files.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { delimiter, join } from "node:path";

import { toolDirectory } from "../../src/install/tool-copy/tool-versions.ts";
import { DOCTOR_ROWS_ENV } from "../../src/ticket-mode/doctor-rows/write.ts";
import { HOST_FILE_ENV } from "../../src/ticket-mode/jobserver/ticket-state-directory.ts";
import type { QueueFile, ServicePorts } from "./board-update-check-run.types.ts";

/**
 * Where everything of one run lives, from its folder alone, so the child that applies an update finds it again.
 * @param directory the run's throwaway folder
 */
export function layoutOf(directory: string) {
  const org = join(directory, "org");
  return {
    directory, org, tool: toolDirectory({ ATOMAUT_HOME: org }, join(directory, "home")), remote: join(directory, "remote"), state: join(directory, "state"), stub: join(directory, "stub"), hostPath: join(directory, "host.json"),
    queuePath: join(directory, "state", "tickets", "queue.json"), panePid: join(directory, "pane.pid"), pids: join(directory, "services.json"), ports: join(directory, "ports.json"), log: join(directory, "update.log"),
  };
}
export type Layout = ReturnType<typeof layoutOf>;

export const servicesEnvironment = (layout: Layout): NodeJS.ProcessEnv => ({
  ...process.env, ATOMAUT_HOME: layout.org, [HOST_FILE_ENV]: layout.hostPath, HOME: join(layout.directory, "home"), XDG_CONFIG_HOME: join(layout.directory, "xdg"), [DOCTOR_ROWS_ENV]: "off", PATH: `${layout.stub}${delimiter}${process.env.PATH ?? ""}`,
});

export const portsOf = (layout: Layout): ServicePorts => JSON.parse(readFileSync(layout.ports, "utf8")) as ServicePorts;

/**
 * The live runs of the throwaway queue, which `update` reads to decide whether a breaking release drains.
 * @param layout the run's layout
 */
export function liveRuns(layout: Layout): number {
  const queue = JSON.parse(readFileSync(layout.queuePath, "utf8")) as QueueFile;
  return queue.entries.filter((entry) => entry.phase === "running" || entry.phase === "starting").length;
}

export function stopServices(layout: Layout): void {
  if (!existsSync(layout.pids)) return;
  const pids = JSON.parse(readFileSync(layout.pids, "utf8")) as number[];
  for (const pid of pids) {
    try { process.kill(pid, "SIGTERM"); } catch {
      // already gone
    }
  }
}

/**
 * Starts `ticket:serve` and `ticket:ui` through `current`, so each runs on the folder `current` names now, and records their pids.
 * @param layout the run's layout
 */
export function startServices(layout: Layout): ChildProcess[] {
  const bin = join(layout.tool, "current", "src", "bin.ts");
  const children = ["ticket:serve", "ticket:ui"].map((command) => spawn(process.execPath, [bin, command, ...(command === "ticket:ui" ? ["--no-open"] : [])], { env: servicesEnvironment(layout), stdio: "ignore", detached: true }));
  for (const child of children) child.unref();
  writeFileSync(layout.pids, JSON.stringify(children.map((child) => child.pid)));
  return children;
}

/** A free port on 127.0.0.1, found by binding port 0 and letting it go. */
export function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once("error", fail).listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? done(address.port) : fail(new Error("no port was bound"))));
    });
  });
}
