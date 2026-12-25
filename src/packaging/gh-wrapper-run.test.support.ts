/**
 * The `gh` wrapper as the tests run it: its own text with every `@@name@@` placeholder filled with a path nothing here uses (each one is overridden by an
 * environment variable, `A11Y_GH_REAL` or `GH_CONFIG_DIR`), and one start of a script per call, asynchronous so that cases which share nothing run side by side.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";

export type Ran = { status: number | null; stdout: string; stderr: string };

/**
 * The wrapper rendered into a folder of the importing test file.
 * @param prefix the start of the folder's name
 */
export function renderedWrapper(prefix: string): string {
  const text = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(tmpDirForFile(prefix), "gh");
  writeFileSync(rendered, text.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
}

type Where = { env: NodeJS.ProcessEnv; cwd?: string; input?: string };

/**
 * One `sh` run of `argv`, its status and both streams.
 * @param argv the script and its arguments
 * @param where how it runs
 * @param where.env its whole environment
 * @param where.cwd the folder it runs in
 * @param where.input what it is given on stdin; a script that ends without reading it breaks the pipe, which is no failure of the run
 */
export function runSh(argv: string[], { env, cwd, input = "" }: Where): Promise<Ran> {
  const child = spawn("sh", argv, { env, cwd });
  const out = { stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("data", (text) => (out.stdout += text));
  child.stderr.setEncoding("utf8").on("data", (text) => (out.stderr += text));
  return new Promise((done, failed) => {
    child.on("error", failed).on("close", (status) => done({ status, ...out }));
    child.stdin.on("error", (err: NodeJS.ErrnoException) => err.code === "EPIPE" || failed(err)).end(input);
  });
}
