/**
 * The host the `gh` read cache is tested on: a config folder, a stub `gh-real` that numbers its calls, and the wrapper run against them.
 * A read that names no repository could be another's (gh takes it from the directory's remote), so a write to a named repository drops it too.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { renderedWrapper, runSh } from "../gh-wrapper/gh-wrapper-run.test.support.ts";
import type { AgedEntry, GenerationFile } from "./gh-read-cache.test.support.types.ts";

const WORKERS = "a11ign-ai-workers";
const NOW = "2026-10-08T15:00:00Z";
export const HIT = "stdout-of-call-";

const WRAPPER = renderedWrapper("gh-read-cache-render-");

/** A stub `gh-real` that numbers its calls, so the SECOND answer of an uncached read differs from the first and a cache hit is the first one repeated. */
export const host = () => {
  const root = temporaryDirectory("gh-read-cache-4148-");
  const config = configured(root);
  const log = join(root, "calls.log");
  const stub = numberingStub(root, log);
  const rc = join(config, "read-cache");
  const call = (extra: Record<string, string>, ...commandArguments: string[]) => runSh([WRAPPER, ...commandArguments], { cwd: extra.CWD ?? root,
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, A11Y_GH_LEDGER_NOW: NOW, ...extra } });
  const calls = () => linesOf(log);
  const ledgerLines = () => linesOf(join(config, "gh-calls.tsv"));
  return { root, cfg: config, rc, call, calls, ledgerLines, age: (seconds: number) => ageAll(join(rc, "e"), seconds) };
};

/** The config folder under `root`, signed in as the workers' account. */
function configured(root: string): string {
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), `github.com:\n    user: ${WORKERS}\n    oauth_token: not-a-token\n`);
  return config;
}

/**
 * The stub `gh-real` written into `root`, which appends each call it takes to `log`.
 * @param root where the stub goes
 * @param log the file its calls are kept in
 */
function numberingStub(root: string, log: string): string {
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    `echo "$*" >> "${log}"`,
    `n=$(wc -l < "${log}" | tr -d ' ')`,
    String.raw`printf '${HIT}%s\n' "$n"`,
    `echo "stderr-of-call-$n" >&2`,
    `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  return stub;
}

const linesOf = (path: string): string[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean) : []);

/** Every entry in `folder` made `seconds` old. */
function ageAll(folder: string, seconds: number): void {
  for (const name of readdirSync(folder)) ageEntry({ path: join(folder, name), seconds });
}

function ageEntry({ path, seconds }: AgedEntry): void {
  const [first, ...rest] = readFileSync(path, "utf8").split("\n");
  const [, gen] = first.split(" ", 2);
  writeFileSync(path, [`${Math.floor(Date.now() / 1000) - seconds} ${gen}`, ...rest].join("\n"));
}

export type Host = ReturnType<typeof host>;

export const writeGeneration = ({ rc, slug, counter, verifiedSecondsAgo }: GenerationFile) => {
  mkdirSync(join(rc, "gen"), { recursive: true });
  writeFileSync(join(rc, "gen", slug), `${counter} ${Math.floor(Date.now() / 1000) - verifiedSecondsAgo}\n`);
};

/**
 * A tick call stores its entry under generation 1; 200 s later the repository sits at generation `next`.
 *
 * @param sandbox the host the calls run on
 * @param tick the environment that makes the call a tick child
 * @param next the generation the repository moves to
 */
export const storedThenAged = async (sandbox: ReturnType<typeof host>, tick: Record<string, string>, next: number) => {
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: 1, verifiedSecondsAgo: 5 });
  await sandbox.call(tick, "pr", "list");
  sandbox.age(200);
  writeGeneration({ rc: sandbox.rc, slug: "a11ign_agent-org", counter: next, verifiedSecondsAgo: 5 });
};

/**
 * The ledger's tenth field names why a read missed: the ledger holds the subcommand and never the arguments, so a repeated question and a different one each tick could not be told apart.
 *
 * @param h the host whose ledger is read
 */
export const verdictOf = (h: Host) => h.ledgerLines().map((line) => line.split("\t", 10)[9]);
