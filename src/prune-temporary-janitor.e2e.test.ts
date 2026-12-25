// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTmp` here is handed a fake `run` and `--fixtures-only` never reads the pull request list; the one `gh`-reaching family (review leftovers) is not run, and nothing imported reaches the real `gh`
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- `installTmpfiles` and `toolForm` never run `git`; the orphan check that does (`orphanOrigin`) is not imported here
/**
 * a11ign/a11ign#3849: the janitor's families, the fixtures a process holds or a test is still using, and the removal budget of a run, as the
 * tests of the tool read them. The shared fixtures live in packaging/prune-tmp/janitor-fixture.ts; the aged family, the timer and the rules are split
 * out beside it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { HOST, CLI, fresh, fixture } from "./packaging/prune-tmp/janitor-fixture.ts";

test("#3868: the CLI prints the count on its first line", () => {
  const root = fresh("cli-count");
  fixture(root, "watch-cli-cnt1", { hoursOld: 6 });
  mkdirSync(join(root, "other"));
  const environment = { ...process.env, ATOMAUT_HOST: HOST };
  const listed = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--fixtures-only"], { encoding: "utf8", env: environment });
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.split("\n", 1)[0], "tmp-entries: 2");
});
