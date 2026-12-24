/**
 * What `idle-connections.host.test.ts` starts: the two stores of the installed compose file and runs of the Vector binary `ATOMAUT_VECTOR_BIN` names. It needs Docker.
 * @module
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { writeStoreFiles } from "./install.ts";
import { freePort, until } from "./store-fixture.ts";

export const binary = process.env.ATOMAUT_VECTOR_BIN;

const project = `atomaut-monitoring-idle-${process.pid}`;
const children: ChildProcess[] = [];
let isStarted = false;

/** Ends every Vector started here, and takes the stores down. */
export function stopAll(): void {
  for (const child of children) child.kill();
  if (isStarted) execFileSync("docker", ["compose", "--project-name", project, "down", "--volumes"], { stdio: "ignore" });
}

/** The ports of the two stores, started from the installed compose file. */
export async function startStores(): Promise<number[]> {
  const dir = tmpDir("monitoring-idle-");
  writeStoreFiles(dir, process.getuid?.() ?? 0);
  const [logs, metrics] = [await freePort(), await freePort()];
  const env = { ...process.env, MONITORING_UID: String(process.getuid?.()), MONITORING_LOGS_PORT: String(logs), MONITORING_METRICS_PORT: String(metrics) };
  isStarted = true;
  execFileSync("docker", ["compose", "--project-name", project, "--project-directory", dir, "--file", join(dir, "compose.yaml"), "up", "--detach", "victorialogs", "victoriametrics"], { env, stdio: "ignore" });
  for (const port of [logs, metrics]) await until("a store answers", async () => (await fetch(`http://127.0.0.1:${port}/health`)).ok);
  return [logs, metrics];
}

/** Vector with the configuration `yaml`, and what it has written to stderr so far. */
export function vector(yaml: string): () => string {
  const config = join(tmpDir("vector-idle-"), "vector.yaml");
  writeFileSync(config, yaml);
  const child = spawn(binary ?? "", ["--config", config], { stdio: ["ignore", "ignore", "pipe"] });
  children.push(child);
  let said = "";
  child.stderr.on("data", (chunk) => { said += String(chunk); });
  return () => said;
}
