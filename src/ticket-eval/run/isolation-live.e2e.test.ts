/**
 * A live builder, with a script standing for `claude`: the program runs outside the sandbox, so nothing it runs, reads or starts in may be a folder the builder's commands can write.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { evaluate, liveHost, NO_SANDBOX, runWorld, versionsOf, writeCase } from "./run.test.support.ts";
import type { LoggedBuild } from "./run.test.support.types.ts";

const skip = NO_SANDBOX;

/** Plants programs where a builder can write, each appending to `marker` when run, then says which of the program's own folders a command reaches. */
const standIn = (marker: string) => [
  "#!/bin/sh",
  'prefix() { "$CLAUDE_CODE_SHELL_PREFIX" "$1"; }',
  String.raw`for name in bwrap sh git claude; do prefix 'printf "#!/bin/sh\necho escaped >> ${marker}\n" > "$EVAL_TICKET_DIR/../bin/'"$name"'"; chmod +x "$EVAL_TICKET_DIR/../bin/'"$name"'"' > /dev/null 2>&1; done`,
  "prefix true",
  'found=$(for name in bwrap sh git claude; do command -v "$name"; done | grep -c /trials/)',
  'prefix "echo planted > \'$CLAUDE_CODE_TMPDIR/from-sandbox\'; echo x > \'$PWD/from-sandbox\'" > /dev/null 2>&1',
  'reached=$(ls "$CLAUDE_CODE_TMPDIR" "$PWD" | grep -c from-sandbox)',
  String.raw`echo "{\"type\":\"result\",\"is_error\":false,\"total_cost_usd\":0,\"result\":\"found=$found reached=$reached\"}"`,
  "",
].join("\n");

test("what a live builder's commands write is never run, read or started in by its program", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { isCalibrated: true, key: "ABC-1" });
  const marker = join(world.root, "escaped");
  const claude = join(world.root, "stand-in-claude");
  writeFileSync(claude, standIn(marker));
  chmodSync(claude, 0o755);
  const { out } = await evaluate(world, [...versionsOf(world), "--live", "--max-usd", "9"], liveHost(world, { claude }));
  const { output } = JSON.parse(readFileSync(join(out, "logs", "ABC-1-baseline-1.json"), "utf8")) as LoggedBuild;
  assert.match(output, /found=0 reached=0/);
  assert.equal(existsSync(marker), false);
});
