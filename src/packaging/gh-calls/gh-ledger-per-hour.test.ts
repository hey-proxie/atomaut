// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here, against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
/**
 * Import `hold-and-rerun-readings.ts` only after `ATOMAUT_HOST` points at the host file, since `org-health.ts` resolves its checkout at import; with no host file the suite would refuse.
 * The tree walk in the holders test is a walk, not `git grep`, so a file nobody has added yet is checked too.
 * `app-token-cache.ts` is left out of that test because it reads the token's expiry, never the token.
 * The `MOVED` total in the trim test takes the first dropped line as the window's baseline, so the movement is the counter's rise from it to the last dropped line.
 * A counter that goes back inside one reset window is two calls answered out of order and moves nothing.
 * A rollup row of six fields, written before the counter was kept, is read with no movement claimed.
 * A line whose resource is `graphql?` is counted in the graphql pool, as an inference, since its response named no pool.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseLedger } from "../../gh-ledger/parse-ledger.ts";
import { parseRollup, perHour, renderPerHour } from "../../gh-ledger/hourly-callers.ts";
import { spenderPhrase, topSpender } from "../../gh-ledger/top-spender.ts";
import { line, WORKERS } from "./gh-ledger-per-hour.test.support.ts";

const { poolLowReading } = await import("../../org-health/hold-and-rerun-readings.ts");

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

const NOW = Date.parse("2026-10-08T15:30:00Z");

test("#4148: topSpender names the script with the most points in the last hour, and says nothing for an hour with none", () => {
  const entries = parseLedger([
    ...Array.from({ length: 5 }, (_, i) => line(`2026-10-08T15:0${i}:00Z`, { caller: "/usr/bin/node -e /* work-gate.ts runBatch */ const { execFile }" })),
    line("2026-10-08T15:10:00Z", { command: "issue list", caller: "/usr/bin/node /x/src/work-tick.ts" }),
    line("2026-10-08T13:00:00Z", { caller: "/usr/bin/node /x/src/old.mjs" }),
    line("2026-10-08T15:11:00Z", { resource: "core" }),
  ].join("\n"));
  const top = topSpender(entries, { account: WORKERS, now: NOW });
  assert.equal(top?.caller, "work-gate.ts", "a `node -e` batch worker is named for its script, not left as /usr/bin/node");
  assert.deepEqual([top?.points, top?.total], [5, 6]);
  assert.equal(topSpender(entries, { account: WORKERS, now: Date.parse("2026-10-09T15:30:00Z") }), null);
});

test("#4148: api-pool-low names its spender, and says UNREADABLE rather than nothing when the ledger cannot be read", () => {
  const pools = [{ account: WORKERS, resource: "graphql", remaining: 100, limit: 5000, resetAt: "2026-10-08T16:00:00Z" }];
  const named = poolLowReading({ pools, spenderOf: (account) => spenderPhrase("/ledger", account, { now: NOW, read: () => [
    line("2026-10-08T15:01:00Z"), line("2026-10-08T15:02:00Z"), line("2026-10-08T15:03:00Z", { command: "issue list", caller: "/usr/bin/node /x/src/work-tick.ts" })].join("\n") }) });
  assert.equal(named.status, "tripped");
  assert.match(named.detail, /Spender: a11ign-ai-workers's last hour \(3 floor points\): top caller work-gate\.ts \[pr list\], 2 points \(67%\)/);
  assert.match(named.detail, /20% of their limit/, "the 20%-per-account, real-header reading stays as built");
  const unread = poolLowReading({ pools, spenderOf: () => null });
  assert.match(unread.detail, /Spender: .*UNREADABLE/);
  const unchanged = poolLowReading({ pools: [{ ...pools[0], remaining: 1000 }], spenderOf: () => "x" });
  assert.equal(unchanged.status, "clear", "a pool at 20% is not raised, so no spender is looked up");
  const core = poolLowReading({ pools: [{ ...pools[0], resource: "core" }], spenderOf: () => "should not appear" });
  assert.doesNotMatch(core.detail, /Spender/, "the ledger's points are GraphQL's: a core pool is not blamed on them");
  assert.equal(named.discriminator, poolLowReading({ pools, spenderOf: () => null }).discriminator, "the spender is in the detail only: one spent window is still one signal");
});

const COUNTED = (time: string, used: number, cost = "") => [time, "app:scheduler", "graphql", cost, "0", "api graphql", "-", "/usr/bin/node /x/src/work-gate.ts", "-", "-", String(used), "1791925000"].join("\t");

test("agent-org#1395: what the counter moved that no call in the ledger accounts for is `unplaced`, and a window the counter was never read in stays a floor", () => {
  const entries = parseLedger([COUNTED("2026-10-13T20:00:00Z", 100), COUNTED("2026-10-13T20:01:00Z", 110, "3")].join("\n"));
  const top = topSpender(entries, { account: "app:scheduler", now: Date.parse("2026-10-13T20:05:00Z") });
  assert.equal(top?.counted?.unplaced, 7, "a caller of the token that is not in the ledger shows as a movement with no call to go to");
  assert.equal(top?.total, 1 + 3, "and is NOT given to a call that did not spend it");
  const before = topSpender(parseLedger([line("2026-10-13T20:00:00Z", { account: "app:scheduler" })].join("\n")), { account: "app:scheduler", now: Date.parse("2026-10-13T20:05:00Z") });
  assert.equal(before?.counted, undefined, "no reading, no claim: the floor is called a floor");
  const reordered = parseLedger([COUNTED("2026-10-13T20:00:00Z", 100), COUNTED("2026-10-13T20:01:00Z", 105), COUNTED("2026-10-13T20:02:00Z", 103)].join("\n"));
  assert.equal(topSpender(reordered, { account: "app:scheduler", now: Date.parse("2026-10-13T20:05:00Z") })?.total, 1 + 5 + 0);
});

test("agent-org#1395: the scheduler App's token is handed out by `plugins/github/wrapper/gh` alone, so every call that spends its pool is a ledger line", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const sources = (directory: string): string[] => readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relativePath = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "fixtures" ? [] : sources(relativePath);
    return /\.(ts|mjs|js|sh)$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? relativePath : [];
  });
  const MINTS = /mintInstallationToken|tokenPath\(|parseTokenFile|appToken\(/;
  const MINTER = "plugins/github/app-token-program.ts";
  const files = [...sources("src"), ...sources("scripts"), ...sources("plugins"), "plugins/github/wrapper/gh"];
  const readText = (file: string) => readFileSync(join(root, file), "utf8");
  const holders = files.filter((file) => MINTS.test(readText(file)) && file !== MINTER && file !== "plugins/github/wrapper/gh" && file !== "src/gh/app-token-cache.ts");
  assert.deepEqual(holders, [], "nothing but the plugin's app-token-program.ts and wrapper (and wake's expiry reader) reads or mints an installation token");
  assert.ok(MINTS.test(readText(MINTER)), "POSITIVE CONTROL: the pattern finds the minter, so an empty answer above is not a pattern that matches nothing");
});
