/**
 * The throwaway run's folder layout, and the two services it starts and stops, for the update check in `board-update-check.ts`. Every path comes from the run's folder alone, so a child process finds the same files.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { toolDirectory } from "../src/install/tool-copy/tool-versions.ts";
import { HOST_FILE_ENV } from "../src/ticket-mode/settings/settings.ts";

/**
 * Where everything of one run lives, from its folder alone, so the child that applies an update finds it again.
 * @param dir the run's throwaway folder
 */
export function layoutOf(dir: string) {
  const org = join(dir, "org");
  return {
    dir, org, tool: toolDirectory({ ATOMAUT_HOME: org }, join(dir, "home")), remote: join(dir, "remote"), state: join(dir, "state"), stub: join(dir, "stub"), hostPath: join(dir, "host.json"),
    queuePath: join(dir, "state", "tickets", "queue.json"), panePid: join(dir, "pane.pid"), pids: join(dir, "services.json"), ports: join(dir, "ports.json"), log: join(dir, "update.log"),
  };
}
export type Layout = ReturnType<typeof layoutOf>;

export const servicesEnv = (layout: Layout): NodeJS.ProcessEnv => ({
  ...process.env, ATOMAUT_HOME: layout.org, [HOST_FILE_ENV]: layout.hostPath, HOME: join(layout.dir, "home"), XDG_CONFIG_HOME: join(layout.dir, "xdg"), PATH: `${layout.stub}${delimiter}${process.env.PATH ?? ""}`,
});

export const portsOf = (layout: Layout): { port: number; uiPort: number } => JSON.parse(readFileSync(layout.ports, "utf8")) as { port: number; uiPort: number };

/**
 * The live runs of the throwaway queue, which `update` reads to decide whether a breaking release drains.
 * @param layout the run's layout
 */
export function liveRuns(layout: Layout): number {
  const queue = JSON.parse(readFileSync(layout.queuePath, "utf8")) as { entries: { phase: string }[] };
  return queue.entries.filter((entry) => entry.phase === "running" || entry.phase === "starting").length;
}

export function stopServices(layout: Layout): void {
  if (!existsSync(layout.pids)) return;
  for (const pid of JSON.parse(readFileSync(layout.pids, "utf8")) as number[]) {
    try { process.kill(pid, "SIGTERM"); } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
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
  const children = ["ticket:serve", "ticket:ui"].map((command) => spawn(process.execPath, [bin, command, ...(command === "ticket:ui" ? ["--no-open"] : [])], { env: servicesEnv(layout), stdio: "ignore", detached: true }));
  for (const child of children) child.unref();
  writeFileSync(layout.pids, JSON.stringify(children.map((child) => child.pid)));
  return children;
}

