// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- copies files and reads two JSON documents; nothing here reaches `gh`, `herdr` or `git`
/**
 * (#3057) A COPY OF THE TOOL BESIDE A COPY OF THE PROJECT, for the tests that must run an entry point in a tree of their own.
 *
 * Three tests copied "the repository" by `relative(<src up four>, file)`, which in the monorepo held the tool and the
 * project's `.agent-org/` together. They are two trees now: the tool is this checkout and the project is `HOME_CHECKOUT`.
 * So the tool's files land under `<copyRoot>/packages/agent-org/`, the project's under `<copyRoot>/`, and the copied tool is told the
 * copy is its project by a `host.json` of its own (`ATOMAUT_HOST`), the one way it learns where a project is. That file declares no `stateDir`,
 * and the returned `HOME` is the copy, so a caller that names no `HOME` of its own still keeps the copy's state out of the machine's (HEY-96).
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { localImports } from "../../lib/local-import-closure.ts";
import { HOME_CHECKOUT, HOME_SETTINGS, HOST_ENV } from "../../project/project-config.ts";
import { withoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import type { CauseDeclaration, CopiedTool } from "./copied-tool-fixture.types.ts";

/** This checkout: the tool is its own tree, so `src/packaging` up two is a place the tool owns, not a project file. */
export const TOOL_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Where the project's plugin imports the tool from today (`../../packages/agent-org/src/...`), so a copy must put it there. */
const TOOL_DIR = "packages/agent-org";

const PROJECT_DECLARATION = ".agent-org/project.json";

export const toolFile = (relativePath: string): string => join(TOOL_ROOT, relativePath);

/** Every file `entry` imports, itself included, plus `also` (files reached by a string the static walk cannot read). */
export function importClosure(entry: string, also: string[] = []): Set<string> {
  const files = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    for (const next of localImports(file)) visit(next);
  };
  for (const file of [entry, ...also]) visit(file);
  return files;
}

/**
 * The `pnpm.overrides` that give an offline `pnpm add` of the tool every runtime dependency it declares, each linked to the copy this checkout has installed, so no test reaches a registry.
 * One entry for each of `package.json`'s `dependencies` (the test of this file holds that), so a dependency added to the tool cannot leave the offline install to resolve it from a cold cache.
 * `typescript` is given to the tool alone (`atomaut>`), since the project it is added to has a `typescript` of its own.
 */
export function installedRuntimeOverrides(): Record<string, string> {
  return {
    "@hey-proxie/toolchain": `link:${installedToolchain()}`,
    "playwright-core": `link:${installedPlaywrightCore()}`,
    "@clack/prompts": `link:${installedClackPrompts()}`,
    "smol-toml": `link:${installedSmolToml()}`,
    "atomaut>typescript": `link:${installedTypescript()}`,
    yaml: `link:${installedYaml()}`,
  };
}

/** The directory of the `playwright-core` this checkout resolves: an offline install of the tool is given it, as it is given the toolchain (ticket A11-151). */
export function installedPlaywrightCore(): string {
  return realpathSync(dirname(createRequire(import.meta.url).resolve("playwright-core/package.json")));
}

/** The directory of the `typescript` this checkout resolves: an offline install of the tool is given it, as it is given the toolchain. */
const installedTypescript = (): string => realpathSync(dirname(createRequire(import.meta.url).resolve("typescript/package.json")));

/** The directory of the `@clack/prompts` this checkout resolves: an offline install of the tool is given it, as it is given the toolchain (A11-186, onboard's pickers). */
export function installedClackPrompts(): string {
  return realpathSync(dirname(createRequire(import.meta.url).resolve("@clack/prompts/package.json")));
}

/**
 * The directory of the `smol-toml` this checkout resolves: an offline install of the tool is given it, as it is given the toolchain (A11-221, the atomic reviewer's Codex trust reads Codex's config with it).
 * Its `exports` does not name `package.json`, so the package root is the nearest folder above its entry point that holds one.
 */
export function installedSmolToml(): string {
  let folder = dirname(createRequire(import.meta.url).resolve("smol-toml"));
  while (!existsSync(join(folder, "package.json"))) folder = dirname(folder);
  return realpathSync(folder);
}

/** The directory of the `yaml` this checkout resolves: an offline install of the tool is given it, as it is given the toolchain (HEY-112, the workflow-startups sweep parses a workflow file's `on:` with it at run time). */
export function installedYaml(): string {
  return realpathSync(dirname(createRequire(import.meta.url).resolve("yaml/package.json")));
}

/** The file that loads the code host's `rows` (A11-160): a program whose closure holds it reads the GitHub plugin from disk when it runs, so the copy must hold the plugin. */
const LOADS_CODE_HOST_ROWS = join("src", "plugins", "rows.ts");

/**
 * Copies `files` (absolute paths in this checkout) and the project's declaration under `copyRoot`.
 * The code host is a plugin the program loads when it runs, not an import the closure can see, so a program that asks for its rows gets the GitHub plugin too.
 * The tool's own package.json says "type": "module"; without it the copy's `.ts` files load as CommonJS under node.
 * A closure that imports nothing from the toolchain gets no `node_modules`, which the gate's test relies on; one that does gets only that dependency.
 * @param entry the program to run, in this checkout; its copy is found under `copyRoot` at the same relative path
 * @param files the files to copy, as absolute paths in this checkout
 * @param copyRoot the folder the copy is made in
 * @returns the copy of `entry`, and the environment that makes the copy its own project
 */
export function copyToolAndProject(entry: string, files: Iterable<string>, copyRoot: string): CopiedTool {
  const copied = [...files];
  for (const file of copied) copyInto(join(copyRoot, TOOL_DIR, relative(TOOL_ROOT, file)), file);
  copyCodeHostPluginIfLoaded(copied, copyRoot);
  writeFileSync(join(copyRoot, TOOL_DIR, "package.json"), '{"type":"module"}');
  for (const [file, root] of projectFiles()) copyInto(join(copyRoot, file), join(root, file));
  const hostPath = writeCopyHost(copyRoot);
  linkToolchainIfImported(copied, copyRoot);
  return { entry: join(copyRoot, TOOL_DIR, relative(TOOL_ROOT, entry)), env: { [HOST_ENV]: hostPath, HOME: copyRoot } };
}

function copyCodeHostPluginIfLoaded(copied: string[], copyRoot: string): void {
  if (copied.every((file) => relative(TOOL_ROOT, file) !== LOADS_CODE_HOST_ROWS)) return;
  const pluginFiles = pluginFilesUnder(join("plugins", "github"));
  for (const path of pluginFiles) copyInto(join(copyRoot, TOOL_DIR, path), join(TOOL_ROOT, path));
}

function writeCopyHost(copyRoot: string): string {
  const hostSource = process.env[HOST_ENV] ?? join(HOME_SETTINGS, ".agent-org/host.json");
  const host = withoutStateDirectory(readFileSync(hostSource, "utf8"));
  const hostPath = join(copyRoot, ".agent-org/host.json");
  writeFileSync(hostPath, JSON.stringify({ ...host, projects: [{ id: host.primary, checkout: copyRoot }] }));
  return hostPath;
}

function linkToolchainIfImported(copied: string[], copyRoot: string): void {
  if (copied.some((file) => /\b(?:from|import)\s*\(?\s*["']@a11ign\/toolchain\//.test(readFileSync(file, "utf8")))) linkToolchain(copyRoot);
}

/** Every non-test file under `directory`, as paths from `TOOL_ROOT`. */
function pluginFilesUnder(directory: string): string[] {
  return readdirSync(join(TOOL_ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return pluginFilesUnder(path);
    return entry.name.endsWith(".test.ts") ? [] : [path];
  });
}

function copyInto(target: string, source: string): void {
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
}

/**
 * The tool's one declared dependency (`@hey-proxie/toolchain`, a11ign/agent-org#522), linked where a bare specifier in a copy under `root` finds it.
 * It is ALL a copy gets: the closure copied above follows relative imports only, so a copy is still a tree with no other `node_modules`.
 */
export function linkToolchain(root: string): void {
  const link = join(root, "node_modules/@hey-proxie/toolchain");
  if (existsSync(link)) return;
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(installedToolchain(), link);
}

/** The directory of the `@hey-proxie/toolchain` this checkout resolves: the one a staged tree or an offline install is given, so no test reaches a registry. */
export function installedToolchain(): string {
  const toolchainEntry = createRequire(import.meta.url).resolve("@hey-proxie/toolchain/lib/git-env");
  return realpathSync(join(dirname(toolchainEntry), "..", ".."));
}

/**
 * The project's files a copied tool reads at import: its declaration, and the plugin that declaration names (imported DYNAMICALLY, so
 * `localImports` cannot see it). The plugin is READ from the declaration rather than listed by name, so the project renaming it
 * (`causes.ts` to `causes.ts`, a11ign/a11ign#4393) cannot break a test here before this list moves. Each comes with the root it is read from: the
 * declaration is a settings file, and the plugin the project's code, read in its checkout (`projectCauseDeclarations`, HEY-2); the copy holds both in one folder.
 */
function projectFiles(): [file: string, root: string][] {
  const declaration = JSON.parse(readFileSync(join(HOME_SETTINGS, PROJECT_DECLARATION), "utf8")) as CauseDeclaration;
  const plugin = declaration.causes?.module;
  return plugin === undefined ? [[PROJECT_DECLARATION, HOME_SETTINGS]] : [[PROJECT_DECLARATION, HOME_SETTINGS], [join(".agent-org", plugin), HOME_CHECKOUT]];
}
