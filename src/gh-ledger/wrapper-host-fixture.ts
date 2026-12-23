/**
 * no-token: gh -- the wrapper is rendered and run against a stub `gh-real` written here; no real `gh` starts.
 *
 * The rendered `gh` wrapper and the stub host the tests of this folder run it on.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpDirForFile, tmpDir } from "../lib/tmp-fixture.ts";
import { spawnSync } from "node:child_process";
import { QUEUE_DIR } from "./retry-queue.ts";

export const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
export const WRAPPER = (() => {
  const rendered = join(tmpDirForFile("gh-ledger-render-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

export const GRAPHQL_REFUSAL = "GraphQL: API rate limit already exceeded for user ID 328832207.";
export const REST_REFUSAL = "gh: API rate limit exceeded for user ID 328832207. (HTTP 403)";

type StubAnswer = { reply: string; status: number; headers: string };

/**
 * A host with a stub `gh-real`. The stub logs every call it gets (its arguments, the directory it ran in and its stdin) to `calls`, answers a
 * call that carries `-i` (the wrapper's probe) with the headers `HEADERS` names, and otherwise prints `REPLY` to stderr and exits `REPLY_STATUS`.
 */
export const host = ({ reply = "", status = 0, headers = "" }: Partial<StubAnswer> = {}) => {
  const files = hostFiles({ reply, status, headers });
  writeStub(files);
  const { root, cfg, calls, stub } = files;
  const env = { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: cfg, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", A11Y_GH_LEDGER: join(cfg, "gh-calls.tsv") };
  const set = (next: Partial<StubAnswer>) => answerWith(files, { reply, status, headers }, next);
  return { root, cfg, env, run: wrapperRunner(root, env), set, ledger: env.A11Y_GH_LEDGER, queue: join(cfg, QUEUE_DIR), calls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""), stub };
};

function hostFiles({ reply, status, headers }: StubAnswer) {
  const root = tmpDir("gh-ledger-4898-");
  const paths = { root, cfg: join(root, "cfg"), calls: join(root, "calls"), mode: join(root, "mode"), stub: join(root, "gh-real") };
  mkdirSync(paths.cfg);
  writeFileSync(join(paths.cfg, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  writeFileSync(paths.mode, `${status}\n${reply}\n`);
  writeFileSync(join(root, "headers"), headers);
  return paths;
}

function writeStub({ root, calls, mode, stub }: ReturnType<typeof hostFiles>): void {
  writeFileSync(stub, ["#!/bin/sh",
    // the wrapper's probe is `api -i graphql ...`; the `-i` it puts AFTER `graphql` on a call of its own (agent-org#1395) is that call, answered as it is
    `if [ "$2" = -i ]; then cat "${root}/headers"; exit 0; fi`,
    `{ printf 'ARGS'; for a in "$@"; do printf '<%s>' "$a"; done; printf '\\nCWD %s\\nIN ' "$PWD"; cat 2>/dev/null; printf '\\n--\\n'; } >> "${calls}"`,
    `st=$(sed -n 1p "${mode}"); sed -n '2,$p' "${mode}" >&2; exit "$st"`, ""].join("\n"), { mode: 0o755 });
}

function answerWith(files: ReturnType<typeof hostFiles>, made: StubAnswer, next: Partial<StubAnswer>): void {
  if (next.reply !== undefined || next.status !== undefined) writeFileSync(files.mode, `${next.status ?? made.status}\n${next.reply ?? made.reply}\n`);
  if (next.headers !== undefined) writeFileSync(join(files.root, "headers"), next.headers);
}

function wrapperRunner(root: string, env: Record<string, string>) {
  return (extra: Record<string, string>, input: string, ...args: string[]) => {
    const spawned = spawnSync("sh", [WRAPPER, ...args], { encoding: "utf8", env: { ...env, ...extra }, input, cwd: root });
    return { status: spawned.status, stderr: spawned.stderr, stdout: spawned.stdout };
  };
}

export const inOneHour = () => Math.floor(Date.now() / 1000) + 1800;

export const NOW = Date.parse("2026-10-10T22:00:00Z");

export const LEDGER_CLI = fileURLToPath(new URL("../gh-ledger.ts", import.meta.url));
export const ACCOUNT = "a11ign-ai-workers";
