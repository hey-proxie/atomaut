/**
 * What `idle-connections.host.test.ts` starts: the two stores of the installed compose file and runs of the Vector binary `ATOMAUT_VECTOR_BIN` names. It needs Docker.
 * @module
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { StderrSoFar } from "./idle-connections-fixture.types.ts";
import { writeStoreFiles } from "./install-program/store-files.ts";
import { freePort, until } from "./store-fixture.ts";

export const binary = process.env.ATOMAUT_VECTOR_BIN;

const project = `atomaut-monitoring-idle-${process.pid}`;
const children: ChildProcess[] = [];
const storeState = { isStarted: false };

/** Ends every Vector started here, and takes the stores down. */
export function stopAll(): void {
  for (const child of children) child.kill();
  if (storeState.isStarted) execFileSync("docker", ["compose", "--project-name", project, "down", "--volumes"], { stdio: "ignore" });
}

/** The ports of the two stores, started from the installed compose file. */
export async function startStores(): Promise<number[]> {
  const directory = temporaryDirectory("monitoring-idle-");
  writeStoreFiles(directory, process.getuid?.() ?? 0);
  const [logs, metrics] = [await freePort(), await freePort()];
  const environment = { ...process.env, MONITORING_UID: String(process.getuid?.()), MONITORING_LOGS_PORT: String(logs), MONITORING_METRICS_PORT: String(metrics) };
  storeState.isStarted = true;
  execFileSync("docker", ["compose", "--project-name", project, "--project-directory", directory, "--file", join(directory, "compose.yaml"), "up", "--detach", "victorialogs", "victoriametrics"], { env: environment, stdio: "ignore" });
  for (const port of [logs, metrics]) await waitUntilHealthy(port);
  return [logs, metrics];
}

/** Waits until the store on `port` answers its health check. */
async function waitUntilHealthy(port: number): Promise<void> {
  await until("a store answers", async () => {
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    return response.ok;
  });
}

/** Vector with the configuration `yaml`, and what it has written to stderr so far. */
export function vector(yaml: string): StderrSoFar {
  const config = join(temporaryDirectory("vector-idle-"), "vector.yaml");
  writeFileSync(config, yaml);
  const child = spawn(binary ?? "", ["--config", config], { stdio: ["ignore", "ignore", "pipe"] });
  children.push(child);
  let said = "";
  child.stderr.on("data", (chunk) => { said += String(chunk); });
  return () => said;
}
