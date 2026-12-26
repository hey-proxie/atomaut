/**
 * no-token: gh -- the wrapper is rendered and run against a stub `gh-real` written here; no real `gh` starts.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { temporaryDirectoryForFile, temporaryDirectory } from "../lib/temporary-fixture.ts";
import { spawnSync } from "node:child_process";
import { QUEUE_DIR } from "./retry-queue.ts";
import type { StubAnswer } from "./wrapper-host-fixture.types.ts";

export const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
export const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-ledger-render-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

export const GRAPHQL_REFUSAL = "GraphQL: API rate limit already exceeded for user ID 328832207.";
export const REST_REFUSAL = "gh: API rate limit exceeded for user ID 328832207. (HTTP 403)";

/**
 * A host with a stub `gh-real`. The stub logs every call it gets (its arguments, the directory it ran in and its stdin) to `calls`, answers a
 * call that carries `-i` (the wrapper's probe) with the headers `HEADERS` names, and otherwise prints `REPLY` to stderr and exits `REPLY_STATUS`.
 *
 * @param given the stub's first answer; each field is optional
 * @param given.reply the text the stub prints to stderr
 * @param given.status the exit status the stub returns
 * @param given.headers the headers the stub answers the wrapper's probe with
 */
export const host = ({ reply = "", status = 0, headers = "" }: Partial<StubAnswer> = {}) => {
  const files = hostFiles({ reply, status, headers });
  writeStub(files);
  const { root, cfg, calls, stub } = files;
  const environment = { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: cfg, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(cfg, "gh-calls.tsv") };
  const set = (next: Partial<StubAnswer>) => answerWith(files, { reply, status, headers }, next);
  return { root, cfg, env: environment, run: wrapperRunner(root, environment), set, ledger: environment.A11Y_GH_LEDGER, queue: join(cfg, QUEUE_DIR), calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""), stub };
};

function hostFiles({ reply, status, headers }: StubAnswer) {
  const root = temporaryDirectory("gh-ledger-4898-");
  const paths = { root, cfg: join(root, "cfg"), calls: join(root, "calls"), mode: join(root, "mode"), stub: join(root, "gh-real") };
  mkdirSync(paths.cfg);
  writeFileSync(join(paths.cfg, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  writeFileSync(paths.mode, `${status}\n${reply}\n`);
  writeFileSync(join(root, "headers"), headers);
  return paths;
}

/**
 * Writes the stub `gh-real`. The wrapper's probe is its own call, `api -i graphql`, so the call whose second argument is `-i` is that probe and is answered as it is.
 *
 * @param given the host's files, as `hostFiles` returns them
 * @param given.root the host's root folder
 * @param given.calls the file the stub logs its calls to
 * @param given.mode the file that holds the stub's exit status and its stderr reply
 * @param given.stub the path the stub is written to
 */
function writeStub({ root, calls, mode, stub }: ReturnType<typeof hostFiles>): void {
  writeFileSync(stub, ["#!/bin/sh",
    `if [ "$2" = -i ]; then cat "${root}/headers"; exit 0; fi`,
    String.raw`{ printf 'ARGS'; for a in "$@"; do printf '<%s>' "$a"; done; printf '\nCWD %s\nIN ' "$PWD"; cat 2>/dev/null; printf '\n--\n'; } >> "${calls}"`,
    `st=$(sed -n 1p "${mode}"); sed -n '2,$p' "${mode}" >&2; exit "$st"`, ""].join("\n"), { mode: 0o755 });
}

function answerWith(files: ReturnType<typeof hostFiles>, made: StubAnswer, next: Partial<StubAnswer>): void {
  if (next.reply !== undefined || next.status !== undefined) writeFileSync(files.mode, `${next.status ?? made.status}\n${next.reply ?? made.reply}\n`);
  if (next.headers !== undefined) writeFileSync(join(files.root, "headers"), next.headers);
}

function wrapperRunner(root: string, environment: Record<string, string>) {
  return (extra: Record<string, string>, input: string, ...commandArguments: string[]) => {
    const spawned = spawnSync("sh", [WRAPPER, ...commandArguments], { encoding: "utf8", env: { ...environment, ...extra }, input, cwd: root });
    return { status: spawned.status, stderr: spawned.stderr, stdout: spawned.stdout };
  };
}

export const inOneHour = () => Math.floor(Date.now() / 1000) + 1800;

export const NOW = Date.parse("2026-10-10T22:00:00Z");

export const LEDGER_CLI = fileURLToPath(new URL("../gh-ledger.ts", import.meta.url));
export const ACCOUNT = "a11ign-ai-workers";
