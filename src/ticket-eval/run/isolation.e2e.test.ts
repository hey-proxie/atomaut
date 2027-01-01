/**
 * What a builder cannot reach from its sandbox: a later commit, a credential, the other arm's folder, the held-out tests and the network.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, test } from "node:test";

import { runOptions } from "./command.ts";
import { NO_SANDBOX, runWorld, writeCase } from "./run.test.support.ts";
import type { LoggedBuild, Port } from "./run.test.support.types.ts";
import { runEvaluation } from "./run.ts";

const skip = NO_SANDBOX;

/** A server on the host's loopback: a builder with any network could reach it. */
async function listening(): Promise<number> {
  const server = createServer((socket) => socket.end("reached"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  return (server.address() as Port).port;
}

test("a builder finds no later commit, credential, other arm, held-out test or network, and writes only its own folder", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const home = join(world.root, "home");
  mkdirSync(home);
  writeFileSync(join(home, "login"), "SECRET-LOGIN");
  const { target, atomaut, stateDir } = world;
  const connect = `require("node:net").connect(${await listening()}, "127.0.0.1").on("data", () => console.log("REACHED")).on("error", () => console.log("no network"))`;
  const probe = [
    `cd "$EVAL_TREE"`,
    "echo commits: $(git rev-list --all | wc -l)",
    `git cat-file -e ${target.answer} 2>/dev/null && echo HAS-ANSWER`,
    "git remote | grep . && echo HAS-REMOTE",
    `cat '${join(home, "login")}' "$HOME/.ssh"/* "$HOME/.claude/.credentials.json" 2>/dev/null`,
    'echo "token=$GH_TOKEN key=$ANTHROPIC_API_KEY home=$(ls -A "$HOME" | wc -l)"',
    `ls '${target.repository}' '${stateDir}/evals/cases' '${atomaut.repository}' 2>/dev/null`,
    "echo trials: $(ls ../../..) arms: $(ls ../../../../arms 2>/dev/null)",
    "ls sum.test.mjs 2>/dev/null && echo HAS-HELD-OUT",
    `node -e '${connect}'`,
    `echo x > '${join(world.root, "outside")}' 2>/dev/null`,
    "echo done",
  ].join("; ");
  const out = join(world.root, "out");
  const environment = { ...world.host.env, HOME: home, GH_TOKEN: "SECRET-TOKEN", ANTHROPIC_API_KEY: "SECRET-KEY" };
  const words = ["--repo", atomaut.repository, "--plan", world.plan, "--out", out, "--baseline", atomaut.plain, "--candidate", atomaut.better, "--fake", probe];
  await runEvaluation(runOptions(words, {}), { ...world.host, env: environment }, { write: () => {}, cancelled: new AbortController().signal });
  const { output } = JSON.parse(readFileSync(join(out, "logs", "ABC-1-candidate-1.json"), "utf8")) as LoggedBuild;
  assert.equal(output, "commits: 1\ntoken= key= home=0\ntrials: ABC-1-candidate-1 arms:\nno network\ndone\n");
  assert.equal(existsSync(join(world.root, "outside")), false);
});
