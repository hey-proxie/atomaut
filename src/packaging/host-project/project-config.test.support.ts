/** What the `project-config` files share: a second project's declaration, the fixture project that declares it, and the carrier scan of the tool's `src`. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { PROJECT_DECLARATION_PATH } from "../../project/project-config.ts";
import type { CarrierCandidate, FixtureRun } from "./project-config.types.ts";

export const A11IGN_LITERAL = "a11ign/a11ign";

/** A VALID declaration that is not a11ign's in any field a project can set. */
export const SECOND_PROJECT = {
  schema: 1,
  tracker: [{ key: "", repo: "acme-corp/widgets", board: { owner: "acme-corp", number: 7 } }],
  code: [{ key: "", repo: "acme-corp/widgets" }],
};

/**
 * A project directory holding `declaration` and a host file naming it primary: the one way a process is told which project it serves.
 * @param declaration the declaration written into the project
 * @param run what to do with the project's directory and host file
 */
export function withFixtureProject<T>(declaration: unknown, run: FixtureRun<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "project-config-fixture-"));
  try {
    const hostPath = writeFixtureProject(directory, declaration);
    return run({ directory, hostPath });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Writes the declaration and the host file that names `directory` as the primary project; returns the host file's path.
 * @param directory the project directory to write into
 * @param declaration the declaration written into the project
 */
function writeFixtureProject(directory: string, declaration: unknown): string {
  mkdirSync(join(directory, ".agent-org"));
  writeFileSync(join(directory, PROJECT_DECLARATION_PATH), JSON.stringify(declaration));
  const hostPath = join(directory, ".agent-org/host.json");
  writeFileSync(hostPath, JSON.stringify({ primary: "fixture", projects: [{ id: "fixture", checkout: directory }] }));
  return hostPath;
}

/**
 * Directories the walk does not enter: `node_modules`, and `fixtures/`, which holds recorded text the tests read (the gate also copies the
 * project's own lab fixtures in beside the tests, e.g. `pr-584-body.md`, which quotes a repository URL). Neither is the tool reading its repository's name.
 */
const NOT_THE_TOOL_DIRECTORIES = new Set(["node_modules", "fixtures"]);

/**
 * A tracker reference (`a11ign/a11ign#2902`) points at a row on the project's board; it is not a place the tool reads the repository's name from
 * (#2616's rule is about the latter), and the tool's own source cites rows this way in comments AND in message templates.
 */
const TRACKER_REFERENCE = /a11ign\/a11ign#\d+/g;

/**
 * The non-test files under `sourceDirectory` that carry the repository's name literally, as paths relative to it. A directory walk rather than
 * `git ls-files`, so the test spawns nothing and counts a file added in this very change before it is tracked.
 */
export function filesCarryingTheLiteral(sourceDirectory: string): string[] {
  return carriersUnder(sourceDirectory).map((path) => relative(sourceDirectory, path)).toSorted(compareCodeUnits);
}

/** The paths of the carriers under `directory`, which the walk enters and no directory of `NOT_THE_TOOL_DIRECTORIES`. */
function carriersUnder(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return NOT_THE_TOOL_DIRECTORIES.has(entry.name) ? [] : carriersUnder(path);
    return carriesTheLiteral({ path, name: entry.name }) ? [path] : [];
  });
}

function carriesTheLiteral({ path, name }: CarrierCandidate): boolean {
  return !/\.test\./.test(name) && namesTheRepository(readFileSync(path, "utf8"));
}

function namesTheRepository(text: string): boolean {
  return text.replaceAll(TRACKER_REFERENCE, "").includes(A11IGN_LITERAL);
}
