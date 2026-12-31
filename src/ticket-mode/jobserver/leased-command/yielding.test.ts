/** HEY-501: the commands that yield a busy core */
import assert from "node:assert/strict";
import { test } from "node:test";

import { isChangedCheck, isYielding } from "./yielding.ts";

const yields = (commands: readonly string[]): boolean[] => commands.map((command) => isYielding(command.split(" ")));

test("HEY-501: a break check and a test run yield, however they are wrapped", () => {
  const checks = [
    "atomaut break-check", "agent-org break-check --base x", "/usr/bin/node /opt/tool/src/bin.ts break-check -- node --test",
    "pnpm test", "npm run test", "yarn test", "pnpm --dir ui run check:changed", "pnpm run check:changed",
    "rstest run", "vitest", "jest", "pytest -q", "python -m pytest", "python3.13 -u -m unittest", "node --test", "node --import ./setup.ts --test a.test.ts",
    "pnpm exec rstest run", "npx vitest", "timeout 600 nice -n 5 env A=1 pnpm test", "./node_modules/.bin/jest",
  ];
  assert.deepEqual(yields(checks).flatMap((is, at) => (is ? [] : [checks[at]])), []);
});

test("HEY-501: any other command keeps its weight", () => {
  const others = [
    "make", "atomaut budget", "node bin.ts budget", "node break-check.ts", "node scripts/bin.ts", "pnpm build", "pnpm run lint", "npm install", "python -m http.server", "python pytest",
    "node app.js --test", "cargo test", "deno --test", "python src/bin.ts break-check", "node break-check", "ruby -m pytest", "sh -c pytest", "env --unknown pytest", "pnpm", "pnpm --unknown test",
  ];
  assert.deepEqual(yields(others).flatMap((is, at) => (is ? [others[at]] : [])), []);
  assert.equal(isYielding([]), false);
});

const isCheck = (line: string): boolean => isChangedCheck(line.split(" "));

test("HEY-618: the changed-files check is known by its script and by its file, and a plan of it is not one", () => {
  const checks = ["pnpm run check:changed -- --base origin/main", "npm run check:changed", "pnpm --dir x check:changed", "node /w/scripts/check-changed.ts", "timeout 600 pnpm run check:changed"];
  const others = ["pnpm test", "rstest run", "pnpm run check:changed -- --plan", "node scripts/check-changed.ts --plan", "node lint.js scripts/check-changed.ts", "node scripts/check-changed/check-plan.ts", "cat scripts/check-changed.ts", "node --test"];
  assert.deepEqual(checks.filter((line) => !isCheck(line)), []);
  assert.deepEqual(others.filter(isCheck), []);
});
