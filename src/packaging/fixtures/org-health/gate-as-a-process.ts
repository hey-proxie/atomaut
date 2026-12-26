// @ts-check
/**
 * Runs the real work gate as a child process against a stub `gh`, a `journalctl` that finds nothing and a githubstatus.com stub, so the
 * org-health tests can say what the gate prints and offers in a process of its own.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STATUS_COMPONENTS = (status: string) => ["Actions", "API Requests", "Git Operations"].map((name) => ({ name, status }));
const STATUS_SUMMARIES = {
  operational: { components: STATUS_COMPONENTS("operational"), incidents: [] },
  incident: { components: STATUS_COMPONENTS("degraded_performance"),
    incidents: [{ id: "stubincident01", name: "Incident with Actions, Pull Requests and Issues", status: "investigating", components: STATUS_COMPONENTS("degraded_performance") }] },
};


const GATE_ENTRY = fileURLToPath(new URL("../../../work-gate.ts", import.meta.url));
const STUB_MODE = 0o755;

/**
 * The real gate with a stub `gh` that answers the two list reads with `[]` and refuses every other call, no journal, and githubstatus.com answering `status`. The gate's one HTTP call is stubbed because it asks githubstatus.com once a tick from a child `node -e` with no URL argument; `NODE_OPTIONS=--import` preloads the stub into the gate and the worker beneath it, so the test says the same thing during a GitHub incident as outside one.
 * @param status the githubstatus.com answer the stub gives
 */
export function gateAsAProcess(status: keyof typeof STATUS_SUMMARIES = "operational") {
  const directory = mkdtempSync(join(tmpdir(), "org-health-gate-"));
  try {
    return spawnGateIn(directory, status);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Runs the gate with the stub commands and the status stub written into `directory`, which is also its HOME and the first place on its PATH.
 * @param directory the scratch directory the stubs are written into
 * @param status the githubstatus.com answer the status stub gives
 */
function spawnGateIn(directory: string, status: keyof typeof STATUS_SUMMARIES) {
  writeStubCommands(directory);
  const stub = writeStatusStub(directory, status);
  const nodeOptions = [process.env.NODE_OPTIONS, "--import=" + pathToFileURL(stub).href].filter(Boolean).join(" ");
  return spawnSync(process.execPath, [GATE_ENTRY], { encoding: "utf8", env: { ...process.env, HOME: directory, PATH: `${directory}:${process.env.PATH ?? ""}`, NODE_OPTIONS: nodeOptions } });
}

/** @param directory the scratch directory the `gh` and `journalctl` stubs are written into, executable */
function writeStubCommands(directory: string) {
  writeFileSync(join(directory, "gh"), "#!/bin/sh\ncase \"$*\" in\n  \"pr list\"*|\"issue list\"*) printf '%s' '[]' ;;\n  *) exit 1 ;;\nesac\n");
  writeFileSync(join(directory, "journalctl"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(directory, "gh"), STUB_MODE);
  chmodSync(join(directory, "journalctl"), STUB_MODE);
}

/**
 * @param directory the scratch directory the stub module is written into
 * @param status the githubstatus.com answer the stub gives
 * @returns the path of the stub module, which `NODE_OPTIONS=--import` preloads
 */
function writeStatusStub(directory: string, status: keyof typeof STATUS_SUMMARIES): string {
  const stub = join(directory, "github-status-stub.mjs");
  writeFileSync(stub, "const summary = " + JSON.stringify(STATUS_SUMMARIES[status]) + ";\n"
    + "globalThis.fetch = async () => new Response(JSON.stringify(summary), { status: 200, headers: { \"content-type\": \"application/json\" } });\n");
  return stub;
}
