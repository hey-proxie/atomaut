// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the command over throwaway git repositories in temporary directories; nothing reaches GitHub
/**
 * HEY-224, the `primary:update` command itself: its exit status, output and refusals, over real repositories. Which primary it moves is decided in `update-primary-repository.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { headOf, twoPrimaries } from "./update-primary-repository-fixture.ts";

const SCRIPT = fileURLToPath(new URL("../../update-primary.ts", import.meta.url));

/** Runs the command with `arguments_` in `cwd`, its environment the shell's with `environment` laid over it (`undefined` removes a variable). */
function run(cwd: string, arguments_: string[], environment: Record<string, string | undefined>) {
  const child: Record<string, string | undefined> = { ...process.env, ...environment };
  for (const [key, value] of Object.entries(child)) if (value === undefined) delete child[key];
  return spawnSync(process.execPath, [SCRIPT, ...arguments_], { cwd, env: child as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
}

test("a ticket run with no ATOMAUT_HOST updates the repository it is run in", () => {
  const world = twoPrimaries();
  const result = run(world.control.worktree, [], { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: world.host });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(String.raw`primary:update: ${world.control.primary}\n`));
  assert.match(result.stdout, /primary checkout detached at origin\/main \([0-9a-f]{40}\)/);
  assert.equal(headOf(world.control.primary), world.newest, "control's primary is at control's origin/main");
  assert.equal(headOf(world.witness.primary), world.stale, "witness's primary, the host's primary project, did not move");
});

test("an unknown --repo refuses, naming the host file and the names it holds, and moves nothing", () => {
  const world = twoPrimaries();
  const result = run(world.control.worktree, ["--repo=nope"], { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: world.host });
  assert.notEqual(result.status, 0);
  assert.ok(result.stderr.includes(world.host), result.stderr);
  assert.match(result.stderr, /holds: witness, control/);
  assert.equal(headOf(world.control.primary), world.stale);
  assert.equal(headOf(world.witness.primary), world.stale);
});

test("the module loads without a project: a bad flag is refused by the flag check, and the host-primary fallback is the project-config refusal", () => {
  const outside = realpathSync(temporaryDirectory("primary-update-outside-"));
  const environment = { ATOMAUT_HOST: undefined, ATOMAUT_TICKET_HOST: undefined };
  const flag = run(outside, ["--nonsense"], environment);
  assert.equal(flag.status, 2, flag.stderr);
  assert.match(flag.stderr, /unknown flag --nonsense/);
  const fallback = run(outside, [], environment);
  assert.notEqual(fallback.status, 0);
  assert.match(fallback.stderr, /ProjectDeclarationRefusal[^\n]*ATOMAUT_HOST/);
});
