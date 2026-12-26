/**
 * What the three `standalone-roots` files share: each module's root-derived value, and the scratch project a fixture host names.
 * It imports nothing that loads `project-config.ts`, which fixes the project at import: a file sets `$ATOMAUT_HOST` first and imports the tool after.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { LaneRow, Module } from "./standalone-roots.types.ts";

const scratchDirectories: string[] = [];

export function removeScratch(): void {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
}

const FIXTURE_LANES = { lanes: [{ lane: "fixture-lane", owner: "fixture-owner", branchPrefixes: ["fx/"], paths: ["fx/"], why: "fixture" }] };
const FIXTURE_FACTS = { owned: ["fixture-owned/"], facts: [{ id: "fixture-fact", states: ["x"] }] };
const FIXTURE_ROOT_FILE = "FIXTURE-ROOT-FILE.md";

/**
 * A scratch project in a plain folder: a declaration, the two owner-maintained files and one root file.
 * `cause-declaration.ts` requires the plugin the declaration names at import, and a second project cannot reach a11ign's `src` by relative path, so the fixture brings a plugin of its own that declares no causes.
 * `project-roles.ts` refuses a project without its role briefs.
 * The plugin goes where the copied declaration names it, since CI pins a project at a ref that may still say `causes.mjs`.
 * @param repository the project whose declaration and roles are copied
 */
export function fixtureProject(repository: string): string {
  const checkout = join(scratch(), "fixture-project");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  mkdirSync(join(checkout, "docs"), { recursive: true });
  cpSync(join(repository, ".agent-org/project.json"), join(checkout, ".agent-org/project.json"));
  cpSync(join(repository, ".agent-org/roles"), join(checkout, ".agent-org/roles"), { recursive: true });
  const causes = JSON.parse(readFileSync(join(checkout, ".agent-org/project.json"), "utf8")).causes;
  if (causes !== undefined) { writeCausePlugin(checkout, causes.module); }
  writeOwnerFiles(checkout);
  return checkout;
}

/** The two owner-maintained files and the root file, written into `checkout`. */
function writeOwnerFiles(checkout: string): void {
  writeFileSync(join(checkout, "docs/lane-ownership.json"), JSON.stringify(FIXTURE_LANES));
  writeFileSync(join(checkout, "docs/owned-path-facts.json"), JSON.stringify(FIXTURE_FACTS));
  writeFileSync(join(checkout, FIXTURE_ROOT_FILE), "x\n");
}

/** A scratch directory that `removeScratch` takes away. */
export function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "standalone-roots-"));
  scratchDirectories.push(directory);
  return directory;
}

function writeCausePlugin(checkout: string, moduleFile: string): void {
  const pluginPath = join(checkout, ".agent-org", moduleFile);
  mkdirSync(dirname(pluginPath), { recursive: true });
  writeFileSync(pluginPath, "export const causeDeclarations = [];\n");
}

/**
 * a11ign's own host file with its primary replaced: `wake` and `work-gate` read the whole file at import (`home`, `binDir`, `gh`), not only the primary.
 * @param repository the project whose host file is copied
 * @param checkout the project checkout the host file's primary points at
 */
export function writeHost(repository: string, checkout: string): string {
  const path = join(scratch(), "host.json");
  const host = JSON.parse(readFileSync(join(repository, ".agent-org/host.json"), "utf8"));
  writeFileSync(path, JSON.stringify({ ...host, primary: "acme", projects: [{ id: "acme", checkout }] }));
  return path;
}

/** What `git ls-tree <ref> --` would print for the files at the root of `repository`, read from the folder itself. */
export function rootListing(repository: string): string {
  return readdirSync(repository, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `100644 blob ${"0".repeat(40)}\t${entry.name}\n`).join("");
}

export const MODULES: Module[] = [
  { name: "board-data ROOT", file: "board/board-data.ts", load: () => import("../../board/board-data.ts"), read: (m) => m.ROOT,
    expectedInFixture: (checkout) => checkout, expectedInTree: ({ repository }) => repository },
  { name: "lane-ownership loadLanes()", file: "ownership/lane-ownership.ts", load: () => import("../../ownership/lane-ownership.ts"), read: (m) => m.loadLanes()?.lanes.map((row: LaneRow) => row.lane),
    expectedInFixture: () => ["fixture-lane"], expectedInTree: ({ repository }) => JSON.parse(readFileSync(join(repository, "docs/lane-ownership.json"), "utf8")).lanes.map((entry: LaneRow) => entry.lane) },
  { name: "owned-path-signoff loadFacts()", file: "ownership/owned-path-signoff.ts", load: () => import("../../ownership/owned-path-signoff.ts"), read: (m) => m.loadFacts()?.owned ?? null,
    expectedInFixture: () => FIXTURE_FACTS.owned, expectedInTree: ({ repository }) => ownedFactsOf(repository) },
  { name: "region-paths rootFilesOnMain()", file: "specs/region-paths.ts", load: () => import("../../specs/region-paths.ts"), read: (m) => m.rootFilesOnMain().files.has("FIXTURE-ROOT-FILE.md"),
    expectedInFixture: () => true, expectedInTree: () => false },
  { name: "wake REPO_ROOT", file: "wake/reviewer-tokens-and-checkouts.ts", load: () => import("../../wake/reviewer-tokens-and-checkouts.ts"), read: (m) => m.REPO_ROOT,
    expectedInFixture: (checkout) => checkout, expectedInTree: ({ repository }) => repository },
  { name: "work-gate REPO_CHECKOUT", file: "work-gate/reads.ts", load: () => import("../../work-gate/reads.ts"), read: (m) => m.REPO_CHECKOUT,
    expectedInFixture: (checkout) => checkout, expectedInTree: ({ repository }) => repository },
  { name: "board-snapshot-scope SNAPSHOT_DIR", file: "board/board-snapshot-scope.ts", load: () => import("../../board/board-snapshot-scope.ts"), read: (m) => m.SNAPSHOT_DIR,
    expectedInFixture: (checkout) => join(checkout, "runs", "board-snapshots"), expectedInTree: ({ snapshotDirectory }) => snapshotDirectory },
  { name: "host-units REPO_ROOT", file: "host-units/shipped-unit-texts-and-declarations.ts", load: () => import("../../host-units/shipped-unit-texts-and-declarations.ts"), read: (m) => m.REPO_ROOT,
    expectedInFixture: (checkout) => checkout, expectedInTree: ({ repository }) => repository },
];

/**
 * The project's owned-path facts as `loadFacts()` reads them in-tree from `repository`, or `null` when the file is absent (CANNOT_ASK in `owned-path-signoff.ts`): the expectation follows the file and does not assume it is there.
 */
function ownedFactsOf(repository: string): unknown {
  const facts = join(repository, "docs/owned-path-facts.json");
  return existsSync(facts) ? JSON.parse(readFileSync(facts, "utf8")).owned : null;
}
