// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- copies fixture files into a temp directory and sets one environment variable; nothing here reaches `gh`, `herdr` or `git`
/**
 * (#3233) THE PROJECT `host-units.test.ts` RUNS AGAINST: a temp directory built from `fixtures/host-units/`, made the tool's project BEFORE
 * the tool is imported.
 *
 * The tool resolves its project once, at import (`HOME_CHECKOUT`, from `$ATOMAUT_HOST`), and `host-units.ts` derives its unit directory,
 * its `package.json` scripts and its declared keys from it. In CI that was a11ign's live checkout, so the file's verdict moved whenever a11ign
 * merged a unit, a script or a workflow -- and the file had four tests that failed outright anywhere the tool is not laid at
 * `<project>/packages/agent-org`. A fixture project makes both true at once: the tool's own templates are the only a11ign-independent input
 * left, and the layout is one this file builds.
 *
 * IMPORT THIS FIRST. ES modules evaluate in import order, so the environment variable is set before `host-units.ts` (and `project-config.ts`
 * beneath it) are evaluated; it imports nothing from the tool for the same reason.
 */
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";

/** This checkout: the tool is its own tree, whatever the project it serves looks like. */
export const TOOL_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const FIXTURE_DIR = fileURLToPath(new URL("./fixtures/host-units/", import.meta.url));

/** The placeholder `fixtures/host-units/host.json` carries where the project's checkout goes: a temp path is only known once it exists. */
const CHECKOUT_PLACEHOLDER = "@@PROJECT@@";

/**
 * The project holds the tool at `packages/agent-org`, the monorepo shape the shipped templates' `ExecStart` paths are written against.
 * It is a link to this checkout, so those paths read the tool under test and not whatever sits at that path elsewhere.
 */
function buildProject(): string {
  const root = temporaryDirectoryForFile("host-units-project-");
  const declaration = join(root, ".agent-org");
  mkdirSync(declaration);
  cpSync(join(FIXTURE_DIR, "units"), join(declaration, "units"), { recursive: true });
  cpSync(join(FIXTURE_DIR, "scripts"), join(root, "scripts"), { recursive: true });
  cpSync(join(FIXTURE_DIR, "package.json"), join(root, "package.json"));
  cpSync(join(FIXTURE_DIR, "project.json"), join(declaration, "project.json"));
  writeHostDeclaration(declaration, root);
  linkToolAsPackage(root);
  return root;
}

function writeHostDeclaration(declaration: string, root: string): void {
  writeFileSync(join(declaration, "host.json"),
    readFileSync(join(FIXTURE_DIR, "host.json"), "utf8").replace(CHECKOUT_PLACEHOLDER, () => root));
}

function linkToolAsPackage(root: string): void {
  mkdirSync(join(root, "packages"));
  symlinkSync(TOOL_ROOT, join(root, "packages/agent-org"), "dir");
}

/** The fixture project's root, and the process's `$ATOMAUT_HOST` for as long as this file runs. */
export const PROJECT_ROOT = buildProject();
process.env.ATOMAUT_HOST = join(PROJECT_ROOT, ".agent-org/host.json");

/**
 * Loaded after `ATOMAUT_HOST` is set, because the tool resolves its project at import.
 * The tests here run on the fake code host's wrapper, which renders a one-line text of the declared roles; tests of the real wrapper belong to the GitHub plugin, or pass it in as `wrapper`.
 */
const { substituteCodeHost } = await import("../plugins/active.ts");
const { createFakeCodeHost } = await import("../plugins/fakes/code-host.ts");
substituteCodeHost(createFakeCodeHost());
