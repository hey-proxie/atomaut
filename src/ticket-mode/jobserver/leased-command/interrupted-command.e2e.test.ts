/** HEY-610: how a command of `budget run` is started: one that cannot be, and that no signal finds this process deaf to it. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { runInterruptibly } from "./interrupted-command.ts";
import { UNWATCHED } from "./output-loss.ts";

/** The exit status of the command `argv`, and what was said on stderr while it ran. */
async function ran(argv: readonly string[]) {
  const write = process.stderr.write;
  try {
    return await ranOver(argv);
  } finally {
    process.stderr.write = write;
  }
}

/** {@link ran} of `argv`, with stderr taken over and not yet given back. */
async function ranOver(argv: readonly string[]) {
  const said: string[] = [];
  process.stderr.write = (text: string | Uint8Array): boolean => {
    said.push(String(text));
    return true;
  };
  return { code: await runInterruptibly(argv, {}, { output: UNWATCHED }), said: said.join("") };
}

test("a command that does not start answers 127 and is named", async () => {
  const { code, said } = await ran(["/no/such-program"]);
  assert.equal(code, 127);
  assert.match(said, /budget: \/no\/such-program did not start: /);
});

test("the signals are listened for before the command starts, so none that follows it finds this process deaf", async () => {
  const before = process.listenerCount("SIGINT");
  let atStart = before;
  const environment = {
    get READ_AS_THE_COMMAND_STARTS() {
      atStart = process.listenerCount("SIGINT");
      return "";
    },
  };
  assert.equal(await runInterruptibly(["true"], environment, { output: UNWATCHED }), 0);
  assert.equal(atStart, before + 1);
  assert.equal(process.listenerCount("SIGINT"), before);
});

test("HEY-610: the command starts with the score it is given, and this process then has its own again", { skip: !existsSync("/proc/self/oom_score_adj") && "no /proc" }, async () => {
  const own = readFileSync("/proc/self/oom_score_adj", "utf8");
  const score = Number(own) === 1000 ? 999 : 1000;
  const seen = join(temporaryDirectory("score-"), "seen");
  assert.equal(await runInterruptibly(["sh", "-c", `cat /proc/self/oom_score_adj > "${seen}"`], {}, { output: UNWATCHED, oomScore: score }), 0);
  assert.equal(readFileSync(seen, "utf8"), `${score}\n`);
  assert.equal(readFileSync("/proc/self/oom_score_adj", "utf8"), own);
});
