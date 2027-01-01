import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { AllowanceAccount, AllowanceReading } from "../../plugins/contracts/allowances.types.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../../reviewer/reviewer-gh-config-directory.ts";
import { loadSignals } from "../board-signals/store.ts";
import { SOURCES } from "../board-signals/sweep.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import { accountsOf } from "./accounts.ts";
import type { Board, Points, Work } from "./github-allowances.types.ts";
import { ledgerPaths, syncGithubAllowances } from "./sweep.ts";

const NOW = Date.parse("2027-01-01T18:00:00Z");
const appOf = (appId: string, over: Record<string, string> = {}) => ({ mode: "github-apps", appId, keyPath: "/k", ...over });
const ACCOUNT: AllowanceAccount = { app: "atomaut-workers", env: { ATOMAUT_GH_ROLE: "workers" }, pools: ["graphql", "rest"] };

async function inDirectory<T>(work: Work<T>): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "allowances-"));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** A board kept in `stateDirectory` whose GraphQL allowance has `left` points, with what it was asked and what it sent. */
function boardIn(stateDirectory: string, left: Points) {
  const clock = { now: NOW };
  const asked: string[][] = [];
  const sent: Sample[] = [];
  const board: Board = {
    settings: { stateDir: stateDirectory, monitoring: { metrics: "http://store" } },
    now: () => clock.now,
    codeHost: {
      readAllowances: async (accounts) => {
        asked.push(accounts.flatMap(({ pools }) => [...pools]));
        return accounts.flatMap(({ app, pools }) => pools.map((pool): AllowanceReading => ({ app, pool, left: pool === "graphql" ? left() : 4000, limit: 5000, resetsAt: NOW + 900_000 })));
      },
    },
  };
  const seams = { accounts: async () => [ACCOUNT], ledgers: async () => [], send: async (_: string, samples: readonly Sample[]) => { sent.push(...samples); }, say: () => {} };
  return { board, seams, clock, asked, sent };
}

test("HEY-692: the board reads the allowances at most every 2 minutes, sends them, and lists a low one", () => inDirectory(async (directory) => {
  const { board, seams, clock, asked, sent } = boardIn(directory, () => 600);
  await syncGithubAllowances(board, seams);
  clock.now += 119_999;
  await syncGithubAllowances(board, seams);
  assert.equal(asked.length, 1);
  assert.equal(sent.length, 8);
  assert.deepEqual(loadSignals(directory).map(({ kind, target }) => [kind, target]), [["github-allowance-low", "atomaut-workers GraphQL"]]);
  clock.now += 1;
  await syncGithubAllowances(board, seams);
  assert.equal(asked.length, 2);
}));

test("HEY-692: an allowance with nothing left is not asked again before its reset, and the App's other one still is", () => inDirectory(async (directory) => {
  const { board, seams, clock, asked } = boardIn(directory, () => 0);
  await syncGithubAllowances(board, seams);
  clock.now += 120_000;
  await syncGithubAllowances(board, seams);
  clock.now = NOW + 900_000;
  await syncGithubAllowances(board, seams);
  assert.deepEqual(asked, [["graphql", "rest"], ["rest"], ["graphql", "rest"]]);
}));

test("HEY-692: the board's refresh looks at the allowances, and counts the ledger of every account that calls", () => {
  assert.ok(SOURCES.some(({ name }) => name === "github allowances"));
  const directories = [join(homedir(), "workers", "gh"), join(homedir(), "leads", "gh"), join(homedir(), ".config", "gh"), REVIEWER_GH_CONFIG_DIR];
  assert.deepEqual(ledgerPaths(), directories.map((directory) => join(directory, "gh-calls.tsv")));
});

test("HEY-692: an allowance that cannot be read is listed as not read", () => inDirectory(async (directory) => {
  const { board, seams } = boardIn(directory, () => 600);
  const codeHost = { readAllowances: async () => [{ app: ACCOUNT.app, pool: "rest" as const, left: null }] };
  await syncGithubAllowances({ ...board, codeHost }, seams);
  assert.deepEqual(loadSignals(directory).map(({ kind, reason }) => [kind, reason]), [["github-allowance-unread", "GitHub allowance not read: atomaut-workers REST"]]);
}));

test("HEY-692: an App the host file no longer declares loses its signal", () => inDirectory(async (directory) => {
  const { board, seams, clock } = boardIn(directory, () => 600);
  await syncGithubAllowances(board, seams);
  clock.now += 120_000;
  await syncGithubAllowances(board, { ...seams, accounts: async () => [] });
  assert.deepEqual(loadSignals(directory), []);
}));

test("HEY-692: each App the host file declares is read once, by its slug or its role, and a user account is not", () => inDirectory(async (directory) => {
  const path = join(directory, "host.json");
  await writeFile(path, JSON.stringify({ github: { identity: { scheduler: appOf("1", { slug: "atomaut-scheduler" }), workers: appOf("2"), managers: appOf("2"), reviewer: appOf("3") } } }));
  const accounts = await accountsOf(path);
  assert.deepEqual(accounts.map(({ app: name }) => name), ["atomaut-scheduler", "workers", "reviewer"]);
  assert.equal(accounts[2].env.ATOMAUT_GH_ROLE, "reviewer");
  assert.ok(accounts[2].env.GH_CONFIG_DIR);
  await writeFile(path, "{}");
  assert.deepEqual(await accountsOf(path), []);
}));
