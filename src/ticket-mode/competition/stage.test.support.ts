/**
 * Test support for the competition's stage: a repository with a remote, a request, a host whose builders run in the real sandbox, and what is left behind.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { fakeBuilder, liveBuilder } from "../../ticket-eval/run/builders.ts";
import type { RunHost } from "../../ticket-eval/run/run.types.ts";
import { wallRefusal } from "../../ticket-eval/run/wall.ts";
import type { CompetitiveSettings } from "../settings/index.types.ts";
import { fakeReviewer, liveReviewer } from "./review/reviewers.ts";
import type { StageWorld, WorldOptions } from "./stage.test.support.types.ts";
import type { StageHost, StageRequest } from "./stage.types.ts";

/** Why a case that needs the sandbox is skipped, as on a runner whose kernel refuses user namespaces. */
export const NO_SANDBOX: string | false = wallRefusal() ?? false;

const TOOL_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export const SETTINGS: CompetitiveSettings = { enabled: true, builders: 2, reviewers: 2, maxReviewRounds: 2, maxUsd: 8, maxMinutes: 10, models: null };

const FILES: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ name: "widgets", version: "1.0.0", scripts: { test: "node --test" } }),
  "package-lock.json": JSON.stringify({ name: "widgets", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "widgets", version: "1.0.0" } } }),
  "sum.mjs": "export const sum = (a, b) => a + b;\n",
  "sum.test.mjs": 'import assert from "node:assert";\nimport { test } from "node:test";\nimport { sum } from "./sum.mjs";\ntest("sum adds", () => assert.equal(sum(1, 2), 3));\n',
  "old.txt": "to be removed\n",
  "run.sh": "echo run\n",
};

/** The remote and its checkout, built once for a test file and copied for each world. */
const repositories = copiedRepository("atomaut-test-competition-repos-", (root) => {
  const remote = join(root, "remote");
  mkdirSync(remote, { recursive: true });
  fixtureGit(remote, "init", "--quiet", "--initial-branch=main");
  for (const [name, text] of Object.entries(FILES)) writeFileSync(join(remote, name), text);
  fixtureGit(remote, "add", "--all");
  fixtureGit(remote, "commit", "--quiet", "--message", "the start");
  const clone = join(root, "clone");
  fixtureGit(root, "clone", "--quiet", remote, clone);
  return { remote, clone };
});

/** A fresh world: its repository, its folders, and a request for ticket W-1. */
export function stageWorld(): StageWorld {
  const root = temporaryDirectory("atomaut-test-competition-");
  const temporary = join(root, "tmp");
  mkdirSync(temporary, { recursive: true });
  const { clone } = repositories();
  fixtureGit(clone, "remote", "set-url", "origin", join(clone, "..", "remote"));
  const request: StageRequest = {
    version: 1, ticket: { key: "W-1", title: "sum adds", description: "Make sum add more.", branch: "someone/w-1" }, step: null, repository: "widgets",
    clone, base: "main", folder: join(root, "ticket", "competition", "0"), attachments: [], model: "opus", effort: "high",
  };
  return { root, temporary, clone, request };
}

/**
 * A host of `world` whose builders are the shell script `fake`, or a `claude` that is one, with the switch `settings`, the removal `cancelled` and `log`.
 * Its reviewers are what `options` give: `reviewer`, else the script `review`, else the `claude`, else none answers.
 */
export function stageHost(world: StageWorld, options: WorldOptions): StageHost {
  const { fake = "true", claude, settings = () => SETTINGS, cancelled = new AbortController().signal, log = () => {} } = options;
  const environment = { PATH: process.env.PATH, TMPDIR: world.temporary, HOME: join(world.root, "home") };
  const host = {
    stateDir: join(world.root, "state"), isLiveOn: () => false, tokenCap: 1, sourceOf: () => world.clone, toolRoot: TOOL_ROOT,
    claude: claude === undefined ? "claude" : writtenClaude(world, claude), model: "opus", effort: "high", env: environment, now: Date.now,
  };
  const builderOf: StageHost["builderOf"] = (model, launch) => (claude === undefined ? fakeBuilder(fake, launch) : liveBuilder(host, { model, effort: "high" }, launch));
  return { host, settings, builderOf, reviewerOf: reviewersOf(host, options), wrap: (launch) => launch, cancelled, pollMs: 50, log };
}

/** The reviewers of a test's host: the `reviewer` given, else the script `review`, else the `claude` standing for one on `host`, else one that never answers. */
function reviewersOf(host: RunHost, { reviewer, review, claude }: WorldOptions): StageHost["reviewerOf"] {
  return (model, launch) => {
    if (reviewer !== undefined) return reviewer;
    return claude !== undefined && review === undefined ? liveReviewer(host, { model, effort: "high" }, launch) : fakeReviewer(review ?? "exit 1", launch);
  };
}

/** A script in `world` standing for `claude`, which runs `script`. */
function writtenClaude(world: StageWorld, script: string): string {
  const path = join(world.root, "claude");
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** The shell command that prints the result line of `claude -p` with the fields of `result`. */
export const prints = (result: Readonly<Record<string, unknown>>): string => `cat <<'RESULT'\n${JSON.stringify({ type: "result", is_error: false, total_cost_usd: 1, ...result })}\nRESULT\n`;

/** The file `name` that the stage of `request` kept beside its record. */
export const kept = ({ request }: StageWorld, name: string): string => readFileSync(join(request.folder, name), "latin1");

/** Whether the stage of `request` kept a file `name`. */
export const hasKept = ({ request }: StageWorld, name: string): boolean => existsSync(join(request.folder, name));

/** The work folders left in the folder `temporary`. */
export const leftIn = ({ temporary }: StageWorld): string[] => readdirSync(temporary).filter((name) => name.startsWith("atomaut-"));

/** The processes whose command line holds `marker`. */
export function processesWith(marker: string): number[] {
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name) && commandOf(name).includes(marker)).map(Number);
}

function commandOf(pid: string): string {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ");
  } catch {
    return "";
  }
}
