/**
 * a11ign/a11ign#3849: THE /TMP FIXTURE JANITOR -- the third family, the small-batch shape of a run, the timer that runs it and the user
 * tmpfiles rule that ages the private tmp root.
 *
 * The incident (#3846): `/tmp` held 121,411 entries of test fixtures nothing removed, and the kernel's soft lockup at 14:09:00Z was an `rmdir`
 * over a directory that size. So the two things a janitor here must NOT do are as much of the contract as the one thing it must: it must not
 * remove in one pass what accumulated over days, and it must not remove what a process still holds.
 *
 * Every fixture lives under ONE base directory made at the top and removed in `after`, so this file leaves `/tmp` as it found it (#3848). No
 * test reads or writes the real `/tmp`; the one that needs `/proc` builds a fake `proc` directory, which is the shape `processStrings` reads. A symlink's own stat follows its target, and a directory's mtime moves when a link is made, so the test ages the target too. A doomed tree is removed at any age, even though its mtime was refreshed by the removals. The host is named before the tool's modules are imported, because they resolve their project at import. Every removal writes a line to the removal log, and a fixture must not write the host's log.
 */

/**
 * The janitor's test fixtures, shared by the `prune-tmp` janitor tests that are split by subject: one base directory made at the top and
 * removed after the tests, the host declaration the tool reads at import, the fake `/proc` and the clock every run takes, and the fixture and
 * leftover directories the tests age.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { FixtureOptions, LeftoverOptions } from "./janitor-fixture.types.ts";
export const BASE = mkdtempSync(join(tmpdir(), "prune-tmp-janitor-"));
after(() => { rmSync(BASE, { recursive: true, force: true }); });

/** The smallest declaration the tool's modules read at import: a project of nobody's, so nothing here is a11ign's (`installed-layout.e2e.test.ts`'s). */
export const DECLARATION = {
  schema: 1,
  tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

/**
 * A host file naming a project that DECLARES one, made here so no run of this file depends on the layout it sits in (a CI runner holds the tool
 * inside the project; a standalone checkout holds no declaration at all) or on a variable the caller happened to export. #3849's review.
 */
export const HOST = (() => {
  const project = join(BASE, "project");
  mkdirSync(join(project, ".agent-org"), { recursive: true });
  writeFileSync(join(project, ".agent-org", "project.json"), JSON.stringify(DECLARATION));
  const host = join(BASE, "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, primary: "p", projects: [{ id: "p", checkout: project }] }));
  return host;
})();
if (!process.env.ATOMAUT_HOST) process.env.ATOMAUT_HOST = HOST;
export const {
  DOOMED_PREFIX, FIXTURE_PREFIXES, FIXTURE_WINDOW_MS, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS,
  agedFamilyOf, agedPaths, classifyEntry, cliFamilies, doomedPaths, familyOf, newestMtimeMs, processStrings, fixturePaths, formatDryRunReport, formatAppliedReport, pruneTemporary: pruneTemporaryWithClaims, RemovalBudget, removeFromLeaves,
} = await import("../../prune-tmp/prune-tmp-program.ts");
export const { installTmpfiles } = await import("../../host-units/unit-install/unit-writes.ts");
export const { toolForm } = await import("../../host-units/shipped-unit-texts-and-declarations.ts");
export const { REMOVAL_LOG_ENV } = await import("../../worktree/worktree-removal.ts");

process.env[REMOVAL_LOG_ENV] = join(BASE, "worktree-removals");

export const CLI = fileURLToPath(new URL("../../prune-tmp.ts", import.meta.url));
export const SHIPPED = fileURLToPath(new URL("../../../host/", import.meta.url));
export const HOUR_MS = 3_600_000;
export const NOW = Date.UTC(2026, 9, 6, 18, 0, 0);

/** Numbers handed out so far, kept in one object so that every fixture name is unique. */
export const counters = { fresh: 0, proc: 0 };
export const fresh = (label: string): string => {
  counters.fresh += 1;
  const directory = join(BASE, `${label}-${counters.fresh}`);
  mkdirSync(directory);
  return directory;
};

export const noPause = () => {};
export type Dependencies = NonNullable<Parameters<typeof pruneTemporaryWithClaims>[1]>;
/**
 * One run over `root`: no real `/proc` (an empty one), no `gh`, no claim read, no sleeping, and applying.
 * @param root the tmp root the run classifies
 * @param dependencies overrides for the run's dependencies, merged over the defaults
 */
export const run = (root: string, dependencies: Dependencies = {}) => pruneTemporaryWithClaims(root, {
  dryRun: false, now: NOW, procRoot: emptyProc(), run: () => "[]", claim: () => ({ refused: false }), pause: noPause, ...dependencies,
});

export function emptyProc(): string {
  counters.proc += 1;
  const proc = join(BASE, `proc-${counters.proc}`);
  mkdirSync(join(proc, "net"), { recursive: true });
  writeFileSync(join(proc, "net", "unix"), UNIX_TABLE_HEADER);
  return proc;
}

export const UNIX_TABLE_HEADER = "Num       RefCount Protocol Flags    Type St Inode Path\n";

/** A fake `/proc` in which one process names `held` in its argv, which is what `heldEntries` reads. */
export function procHolding(held: string): string {
  const proc = procWithProcess();
  writeFileSync(join(proc, "4242", "cmdline"), `node\0${held}\0`);
  return proc;
}

/** A fake `/proc` with one process directory, `4242`, and nothing in it. */
export function procWithProcess(): string {
  const proc = emptyProc();
  mkdirSync(join(proc, "4242"));
  return proc;
}

export function fixture(root: string, name: string, { hoursOld = 5, files = 0 }: FixtureOptions = {}): string {
  const directory = join(root, name);
  mkdirSync(directory);
  for (let i = 0; i < files; i += 1) writeFileSync(join(directory, `f${i}`), "x");
  const when = new Date(NOW - hoursOld * HOUR_MS);
  for (let i = 0; i < files; i += 1) utimesSync(join(directory, `f${i}`), when, when);
  utimesSync(directory, when, when);
  return directory;
}

export const names = (directory: string): string[] => readdirSync(directory).toSorted(compareCodeUnits);
/**
 * The names a directory holds, or none for a file (`files` left out).
 *
 * @param path the directory, or the file
 * @param files the children a directory is made with, or left out for a file
 */
const childrenOf = (path: string, files?: number): string[] => (files === undefined ? [] : readdirSync(path));

/**
 * A file or directory directly under `root`, last written `hoursOld` hours before NOW (a directory with `files` children, all of that age).
 * @param root the directory the entry is made in
 * @param name the entry's name under root
 * @param given the options, all optional
 * @param given.hoursOld how many hours old the entry reads, 30 by default
 * @param given.files how many children a directory is made with, or left out for a file
 */
export function leftover(root: string, name: string, { hoursOld = 30, files }: LeftoverOptions = {}): string {
  const path = join(root, name);
  if (files === undefined) writeFileSync(path, "x");
  else {
    mkdirSync(path);
    for (let i = 0; i < files; i += 1) writeFileSync(join(path, `f${i}`), "x");
  }
  const when = new Date(NOW - hoursOld * HOUR_MS);
  for (const child of childrenOf(path, files)) utimesSync(join(path, child), when, when);
  utimesSync(path, when, when);
  return path;
}

