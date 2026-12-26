// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- fake git, run and registry seams over a temporary clone folder; no network, no git, no pnpm
/** HEY-203: a clone's install is refreshed from origin's lockfile when it moved, only from versions the release-age rule allows, and never over work or another mover. */
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PublishedAt } from "../../release-age/release-age.types.ts";
import { refreshClone, stampPath } from "./refresh.ts";
import type { CloneUnderTest, InCloneUse, RefreshDependencies, World } from "./refresh.types.ts";
import assert from "node:assert/strict";

const NOW = Date.parse("2026-12-18T06:00:00Z");
const HOUR = 3_600_000;
const lock = (...keys: string[]): string => `lockfileVersion: '9.0'\n\npackages:\n\n${keys.map((key) => `  '${key}':\n    resolution: {integrity: sha512-${key.length}}\n`).join("\n")}`;
const INSTALLED = lock("old@1.0.0");
const TARGET = lock("old@1.0.0", "fresh@2.0.0");


/**
 * The stamp a clone holds, as the refresh wrote it.
 * @param clone the clone's folder
 */
const stampOf = (clone: string): unknown => JSON.parse(readFileSync(stampPath(clone), "utf8"));

/**
 * Run `use` over a clone made for `world`, which the test's teardown removes.
 * @param world what origin holds and what the seams answer
 * @param use the test body
 */
async function inClone(world: World, use: InCloneUse): Promise<void> {
  const { clone, deps, calls } = cloneIn(world);
  await use(clone, deps, calls);
}

/**
 * A clone folder holding an installed lockfile (and a stamp when `world` has one), with fake seams that record every git and run call in `calls`.
 * @param world what origin holds and what the seams answer
 * @returns the clone's folder, the seams, and the calls they recorded
 */
function cloneIn(world: World): CloneUnderTest {
  const clone = temporaryDirectory("clone-install-");
  const calls: string[] = [];
  mkdirSync(join(clone, "node_modules", ".pnpm"), { recursive: true });
  writeFileSync(join(clone, "node_modules", ".pnpm", "lock.yaml"), INSTALLED);
  if (world.stamp !== undefined) writeFileSync(stampPath(clone), JSON.stringify({ lockfile: world.stamp }));
  return { clone, calls, deps: dependenciesOf(world, calls) };
}

/** The fake seams for `world`, recording each git and run call in `calls`. */
function dependenciesOf(world: World, calls: string[]): RefreshDependencies {
  const published: PublishedAt = async (name, version) => {
    if (world.registryDown === true) throw new Error("fetch failed", { cause: { code: "ETIMEDOUT" } });
    return world.published?.[`${name}@${version}`] ?? null;
  };
  return {
    git: async (_cwd, arguments_) => { calls.push(`git ${arguments_.join(" ")}`); return gitAnswer(world, arguments_.join(" ")); },
    published, now: () => NOW, beforeTickOf: () => world.beforeTick ?? null, installArgv: () => ["pnpm", "install", "--frozen-lockfile"],
    run: async (_cwd, argv) => { calls.push(`run ${argv.join(" ")}`); return { status: world.installStatus ?? 0, output: world.installStatus ? "ERR_PNPM_BROKEN_LOCKFILE\nmore" : "done" }; },
  };
}

/** What git prints for the command `call` in `world`; a blob of `null` makes the lockfile lookup fail, as git does for a path the revision lacks. */
function gitAnswer(world: World, call: string): string {
  if (call === "ls-remote --symref origin HEAD") return "ref: refs/heads/main\tHEAD\nabc123\tHEAD\n";
  if (call === "rev-parse --verify --quiet origin/main:pnpm-lock.yaml") {
    const blob = world.blob === undefined ? "blob-new" : world.blob;
    return blob === null ? failed() : `${blob}\n`;
  }
  if (call === "status --porcelain --untracked-files=no") return world.dirty ?? "";
  if (call === "show origin/main:pnpm-lock.yaml") return world.target ?? TARGET;
  if (call === "show origin/main:pnpm-workspace.yaml") return world.workspace ?? failed();
  if (call === "merge-base --is-ancestor HEAD origin/main") return world.ahead === true ? failed() : "";
  return call === "rev-parse origin/main" ? "0123456789abcdef\n" : "";
}

/** Throws as a failed git does. */
function failed(): never {
  throw new Error("exit 1");
}

const old = { "fresh@2.0.0": new Date(NOW - 48 * HOUR).toISOString() };
const young = { "fresh@2.0.0": new Date(NOW - HOUR).toISOString() };

test("when origin/main's lockfile blob differs from the stamp, it fetches, detaches at origin/main, installs frozen, and writes the stamp", async () => {
  await inClone({ published: old, stamp: "blob-old" }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.equal(done.kind, "refreshed");
    const ordered = calls.filter((call) => /fetch|checkout|^run/.test(call));
    assert.deepEqual(ordered, ["git fetch --quiet origin main", "git checkout --detach --quiet origin/main", "run pnpm install --frozen-lockfile"], "in this order");
    assert.deepEqual(stampOf(clone), { lockfile: "blob-new", commit: "0123456789abcdef", at: new Date(NOW).toISOString() });
  });
});

test("with a stamp that already names the blob, nothing is checked out and nothing is installed", async () => {
  await inClone({ published: old, stamp: "blob-new" }, async (clone, dependencies, calls) => {
    assert.deepEqual(await refreshClone("atomaut", clone, dependencies), { kind: "current" });
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)));
  });
});

test("an entry inside the release-age window means no checkout, no install, and the stamp left as it was", async () => {
  await inClone({ published: young, stamp: "blob-old" }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.equal(done.kind, "held");
    assert.ok(done.kind === "held" && /fresh@2\.0\.0.*passes at 2026-12-19T05:00:00\.000Z/.test(done.line), "the line names the entry and when it passes");
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)));
    assert.deepEqual(stampOf(clone), { lockfile: "blob-old" });
  });
});

test("a registry that cannot answer holds the refresh as well", async () => {
  await inClone({ registryDown: true }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.ok(done.kind === "held" && /ETIMEDOUT/.test(done.line));
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)) && !existsSync(stampPath(clone)));
  });
});

test("a dirty tracked tree is skipped naming its paths, and a declared beforeTick is skipped naming it", async () => {
  await inClone({ published: old, dirty: " M package.json\n" }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.ok(done.kind === "skipped" && /not clean \(package\.json\)/.test(done.line));
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)));
  });
  await inClone({ published: old, beforeTick: "pnpm run primary:update" }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.ok(done.kind === "skipped" && /beforeTick `pnpm run primary:update`/.test(done.line));
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)));
  });
});

test("a clone whose HEAD holds commits origin lacks is skipped, and nothing is checked out", async () => {
  await inClone({ published: old, ahead: true }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.ok(done.kind === "skipped" && /holds commits origin does not/.test(done.line));
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)));
  });
});

test("a failed install leaves no stamp, says the exit code and the first error line, and a clone with no lockfile at origin is skipped", async () => {
  await inClone({ published: old, installStatus: 1 }, async (clone, dependencies) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.ok(done.kind === "failed" && /exited 1: ERR_PNPM_BROKEN_LOCKFILE/.test(done.line));
    assert.ok(!existsSync(stampPath(clone)));
  });
  await inClone({ blob: null }, async (clone, dependencies) => {
    const done = await refreshClone("toolchain", clone, dependencies);
    assert.ok(done.kind === "skipped" && /no root pnpm-lock\.yaml/.test(done.line));
  });
});

const OWN_AND_THIRD_PARTY = lock("old@1.0.0", "@hey-proxie/toolchain@0.18.1", "minimatch@11.0.18");
const EXCLUDE_OWN = "packages:\n  - '.'\nminimumReleaseAgeExclude:\n  - '@hey-proxie/*'\n";
const fresh = { "@hey-proxie/toolchain@0.18.1": young["fresh@2.0.0"], "minimatch@11.0.18": young["fresh@2.0.0"] };

test("a fresh @hey-proxie/* entry installs when origin's pnpm-workspace.yaml excludes the scope", async () => {
  await inClone({ target: lock("old@1.0.0", "@hey-proxie/toolchain@0.18.1"), workspace: EXCLUDE_OWN, published: fresh, stamp: "blob-old" }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.equal(done.kind, "refreshed");
    assert.ok(calls.includes("git show origin/main:pnpm-workspace.yaml"));
  });
});

test("a fresh third-party entry is still held beside an excluded own one", async () => {
  await inClone({ target: OWN_AND_THIRD_PARTY, workspace: EXCLUDE_OWN, published: fresh, stamp: "blob-old" }, async (clone, dependencies, calls) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.ok(done.kind === "held" && /minimatch@11\.0\.18/.test(done.line) && !/hey-proxie/.test(done.line));
    assert.ok(calls.every((call) => !/checkout|^run/.test(call)));
  });
});

test("a fresh own entry is held when origin has no pnpm-workspace.yaml", async () => {
  await inClone({ target: lock("old@1.0.0", "@hey-proxie/toolchain@0.18.1"), published: fresh, stamp: "blob-old" }, async (clone, dependencies) => {
    const done = await refreshClone("atomaut", clone, dependencies);
    assert.equal(done.kind, "held");
  });
});
