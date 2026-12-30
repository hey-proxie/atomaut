/**
 * Import `hold-and-rerun-readings.ts` only after `ATOMAUT_HOST` points at the host file, since `org-health.ts` resolves its checkout at import; with no host file the suite would refuse.
 * The tree walk in the holders test is a walk, not `git grep`, so a file nobody has added yet is checked too.
 * `app-token-cache.ts` is left out of that test because it reads the token's expiry, never the token.
 * The `MOVED` total in the trim test takes the first dropped line as the window's baseline, so the movement is the counter's rise from it to the last dropped line.
 * A counter that goes back inside one reset window is two calls answered out of order and moves nothing.
 * A rollup row of six fields, written before the counter was kept, is read with no movement claimed.
 * A line whose resource is `graphql?` is counted in the graphql pool, as an inference, since its response named no pool.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parseRollup, perHour, renderPerHour } from "../../gh-ledger/hourly-callers.ts";
import { parseLedger } from "../../gh-ledger/parse-ledger.ts";
import { line, WORKERS } from "./gh-ledger-per-hour.test.support.ts";

const LEADS = "a11ign-ai-leads";

test("#4148: --per-hour buckets one account's one resource by UTC hour, with the points READ apart from the floor", () => {
  const entries = parseLedger([
    line("2026-10-08T13:00:00Z"), line("2026-10-08T13:59:59Z"), line("2026-10-08T13:30:00Z", { cost: "5" }),
    line("2026-10-08T14:00:00Z", { resource: "graphql?" }),
    line("2026-10-08T13:10:00Z", { resource: "core" }), line("2026-10-08T13:11:00Z", { account: LEADS }),
  ].join("\n"));
  const hours = perHour(entries, [], { account: WORKERS, resource: "graphql" });
  assert.deepEqual(hours, [
    { hour: "2026-10-08T13", calls: 3, read: 5, floor: 7 },
    { hour: "2026-10-08T14", calls: 1, read: 0, floor: 1 },
  ]);
  assert.equal(renderPerHour(hours).split("\n").filter(Boolean).length, 2, "one line per hour");
  assert.match(renderPerHour(hours), /^2026-10-08T13Z +3 calls +5 points read +7 floor points$/m);
  assert.match(renderPerHour([]), /no calls recorded/, "an account with nothing says so rather than printing an empty reading");
});

test("#4148: the rollup is ADDED to the ledger's lines, so an hour present in both is one reading and not two", () => {
  const rollup = parseRollup("2026-10-08T13\t" + WORKERS + "\tgraphql\t10\t4\t12\nnot a rollup line\n2026-10-08T13\t" + WORKERS + "\tgraphql\tx\t1\t1\n");
  assert.equal(rollup.length, 1, "a malformed row is skipped, as a half ledger line is");
  const hours = perHour(parseLedger(line("2026-10-08T13:50:00Z")), rollup, { account: WORKERS, resource: "graphql" });
  assert.deepEqual(hours, [{ hour: "2026-10-08T13", calls: 11, read: 4, floor: 13 }]);
});

test("agent-org#1395: the scheduler App's token is handed out by `plugins/github/wrapper/gh` alone, so every call that spends its pool is a ledger line", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const sources = (directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relativePath = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "fixtures" ? [] : sources(relativePath);
    return /\.(ts|mjs|js|sh)$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? relativePath : [];
  });
  const MINTS = /mintInstallationToken|tokenPath\(|parseTokenFile|appToken\(/;
  const MINTER = "plugins/github/app-token/";
  const files = [...sources("src"), ...sources("scripts"), ...sources("plugins"), "plugins/github/wrapper/gh"];
  const readText = (file: string) => readFileSync(join(root, file), "utf8");
  const holders = files.filter((file) => MINTS.test(readText(file)) && !file.startsWith(MINTER) && file !== "plugins/github/wrapper/gh" && file !== "src/gh/app-token-cache.ts");
  assert.deepEqual(holders, [], "nothing but the plugin's app-token/ modules and wrapper (and wake's expiry reader) reads or mints an installation token");
  assert.ok(MINTS.test(readText(`${MINTER}mint.ts`)), "POSITIVE CONTROL: the pattern finds the minter, so an empty answer above is not a pattern that matches nothing");
});
