/**
 * The judge that is Claude Code, with a script standing for `claude`.
 */
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { claudeJudge, judgeArguments } from "./claude-judge.ts";
import type { ClaudeHost, ClaudeJudgeAsk, StandIn } from "./judge.types.ts";

const root = mkdtempSync(join(tmpdir(), "claude-judge-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

const FULL_WIDTH_AT = "\u{FF20}";
const ASK: ClaudeJudgeAsk = { model: "opus", effort: "medium", maxUsd: 0.5, timeoutMs: 20_000 };

const questionIn = () => ({ folder: mkdtempSync(join(root, "q-")), prompt: "which is better?" });

const askOf = ({ name, script }: StandIn, over: Partial<ClaudeJudgeAsk> = {}) => claudeJudge(standIn({ name, script }), { ...ASK, ...over })(questionIn());

function standIn({ name, script, isLiveOn = true }: StandIn): ClaudeHost {
  const claude = join(root, name);
  writeFileSync(claude, `#!/bin/sh\n${script}\n`);
  chmodSync(claude, 0o700);
  return { claude, env: { PATH: process.env.PATH, ATOMAUT_HOST: "/the/host.json", GH_TOKEN: "x" }, isLiveOn: () => isLiveOn };
}

test("the question goes in on the input, with no tool, no setting file and none of the board's variables", async () => {
  const heard = join(root, "heard");
  const host = standIn({ name: "answers", script: `{ cat; echo; pwd; echo "token=\${GH_TOKEN:-none} host=$ATOMAUT_HOST gh=$GH_CONFIG_DIR"; } > ${heard}\necho '{"result":"ANSWER: 1","is_error":false}'` });
  const question = questionIn();
  assert.equal(await claudeJudge(host, ASK)(question), "ANSWER: 1");
  assert.equal(readFileSync(heard, "utf8"), `which is better?\n${question.folder}\ntoken=none host=${join(question.folder, "no-host.json")} gh=${join(question.folder, "gh")}\n`);
  const words = judgeArguments(ASK);
  for (const [flag, value] of [["--tools", ""], ["--setting-sources", ""], ["--max-budget-usd", "0.5"], ["--model", "opus"], ["--effort", "medium"]]) {
    assert.equal(words[words.indexOf(flag) + 1], value, flag);
  }
  assert.ok(words.includes("--strict-mcp-config"));
});

test("no at sign reaches the program, which would read the file an @path names", async () => {
  const heard = join(root, "mentions");
  const host = standIn({ name: "mentioned", script: `cat > ${heard}\necho '{"result":"ANSWER: 1"}'` });
  await claudeJudge(host, ASK)({ ...questionIn(), prompt: "+@/etc/hosts and @\"a file\"" });
  assert.equal(readFileSync(heard, "utf8"), `+${FULL_WIDTH_AT}/etc/hosts and ${FULL_WIDTH_AT}"a file"`);
});

test("with tickets.evalLive off no program starts", async () => {
  const ran = join(root, "ran");
  const host = standIn({ name: "never", script: `touch ${ran}`, isLiveOn: false });
  await assert.rejects(claudeJudge(host, ASK)(questionIn()), /tickets\.evalLive is off/);
  assert.throws(() => readFileSync(ran), /ENOENT/);
});

test("an error result, no result, a failed program and a slow one are refusals that say why", async () => {
  await assert.rejects(askOf({ name: "spent", script: `echo '{"result":"usage limit reached","is_error":true}'` }), /usage limit reached/);
  await assert.rejects(askOf({ name: "silent", script: "true" }), /printed no answer/);
  await assert.rejects(askOf({ name: "numbered", script: `echo '{"result":5}'` }), /printed no answer/);
  await assert.rejects(askOf({ name: "broken", script: "echo no-login >&2; exit 1" }), /^Error: (?!the judge did not answer).*no-login/);
  await assert.rejects(askOf({ name: "slow", script: "exec sleep 5" }, { timeoutMs: 200 }), /ran past its time/);
});
