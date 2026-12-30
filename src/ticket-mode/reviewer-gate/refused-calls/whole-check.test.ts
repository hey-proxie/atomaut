/** HEY-559: which commands a reviewer is refused as the project's whole check. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { wholeCheckRefusal } from "./whole-check.ts";

const REFUSED = [
  "npm run check:changed", "npm run-script check:changed", "npm run -s check:changed", "npm --prefix sub run check:changed", "npm run check:changed --plan",
  "npm run check:changed -- --fresh", "pnpm check:changed", "pnpm run check:changed", "pnpm -C sub check:changed", "yarn check:changed", "yarn run check:changed",
  "node scripts/check-changed.ts", "node --import ./x.ts /srv/r/scripts/check-changed.ts --fresh", "cd sub && npm run check:changed", "npm run check:changed 2>&1 | tail -20",
  "bash -c 'npm run check:changed'", "nice -n 15 pnpm check:changed", "timeout 600 npm run check:changed", "atomaut budget run --name=check -- npm run check:changed", "CI=1 npm run 'check:changed'",
];

const ALLOWED = [
  "npm run check:changed -- --plan", "pnpm check:changed --plan", "yarn check:changed --plan", "node scripts/check-changed.ts --plan", "npm check:changed",
  "npm test", "npm run lint", "pnpm exec rstest run src/a.test.ts", "node --test scripts/check-changed.test.ts", "node scripts/check-changed/check-plan.ts",
  "echo 'npm run check:changed'", "git grep check:changed", "cat scripts/check-changed.ts", "ssh other npm run check:changed", "npm run check:changed:docs",
];

for (const command of REFUSED) {
  test(`refused: ${command}`, () => assert.match(wholeCheckRefusal(command) ?? "", /^refused, because/));
}

for (const command of ALLOWED) {
  test(`allowed: ${command}`, () => assert.equal(wholeCheckRefusal(command), undefined));
}
