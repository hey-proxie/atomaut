// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`: each child reads a scratch directory this file builds and deletes.
 * `product-home` is the toolchain's and takes its root from where it is installed, so `board-document` hands it `HOME_CHECKOUT`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { hostConfigPath } from "../../host/host-config.ts";
import type { ProjectIdentity, ScratchProject } from "./modules-find-the-project.types.ts";

const MARKER = "https://scratch-project.example/marker";
const HERE = dirname(fileURLToPath(import.meta.url));

/** The tool's own `src`, which these tests live one level inside. */
const SRC = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

/**
 * A project checkout carrying a copy of `.agent-org/` and the three files the modules read, each saying the marker; and the host file naming it.
 * A test that reads the project the host file names cannot tell it apart from the tool's own when the tool also sits in that project, so each child runs against a scratch project whose files are the only ones carrying the marker.
 * The modules read all of the ambient `.agent-org/` and host file at import, so both are copied, not hand-built, since a hand-built one drifts from the schema.
 * The project's plugins name the tool where the monorepo kept it (`packages/agent-org`), so a symlink puts it there too.
 */
function scratchProject(): ScratchProject {
  const root = mkdtempSync(join(tmpdir(), "modules-find-the-project-"));
  scratchDirectories.push(root);
  const checkout = join(root, "project");
  for (const directory of ["docs", "packages"]) mkdirSync(join(checkout, directory), { recursive: true });
  cpSync(join(HOME_CHECKOUT, ".agent-org"), join(checkout, ".agent-org"), { recursive: true });
  writeFileSync(join(checkout, "package.json"), JSON.stringify({ homepage: MARKER }));
  writeFileSync(join(checkout, "docs/row-filing.md"), `${MARKER}\n`);
  symlinkSync(dirname(SRC), join(checkout, "packages/agent-org"));
  const hostFile = join(root, "host.json");
  const ambient = JSON.parse(readFileSync(hostConfigPath(), "utf8"));
  const projects = ambient.projects.map((project: ProjectIdentity) => (project.id === ambient.primary ? { ...project, checkout } : project));
  writeFileSync(hostFile, JSON.stringify({ ...ambient, projects }));
  return { checkout, hostFile };
}

/**
 * Runs `expression` (which may await an import of the module) in a child whose project is `hostFile`'s, and returns what it printed as JSON.
 * @param hostFile the host file the child reads as `ATOMAUT_HOST`
 * @param expression the code the child evaluates and prints, which may await an import
 */
function inChild(hostFile: string, expression: string): unknown {
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `console.log(JSON.stringify(await (${expression})))`],
    { cwd: HERE, encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: hostFile } });
  assert.equal(result.status, 0, `the child died:\n${result.stderr}`);
  return JSON.parse(result.stdout);
}

/**
 * The expression that renders the board document in the child, whose one sentence about the product's home is `productHome(HOME_CHECKOUT)`.
 */
const renderedDocumentHasMarker = () => `(async () => {
  const { document } = await import(${JSON.stringify(`${SRC}/board/board-document.ts`)});
  const { foundByChairman } = await import(${JSON.stringify(`${SRC}/decisions/found-by-chairman.ts`)});
  return document({ since: "2026-01-01T00:00:00Z", all: [], open: [], closed: [], milestones: [], release: null, merges: [], unpushed: 0, strays: [],
    latestGate: null, gateIsFresh: false, foundByChairman: foundByChairman([], new Date()),
    fleetHours: { status: "not instrumented", note: "no total exists." }, achievements: [] }, { text: "x" }).includes(${JSON.stringify(MARKER)});
})()`;

test("the board document says the PROJECT's manifest homepage: the scratch project's, not the file at some depth above the tool", () => {
  const { hostFile } = scratchProject();
  assert.equal(inChild(hostFile, renderedDocumentHasMarker()), true);
});

test("walk-scope's REPO_ROOT is the PROJECT's checkout, the tree every declared scope is relative to", () => {
  const { checkout, hostFile } = scratchProject();
  assert.equal(inChild(hostFile, `import(${JSON.stringify(`${SRC}/lib/walk-scope.ts`)}).then((m) => m.REPO_ROOT)`), realpathSync(checkout));
});

test("ready-label-audit reads the PROJECT's docs/row-filing.md, the guidance a filer reads", () => {
  const { hostFile } = scratchProject();
  assert.equal(inChild(hostFile, `import(${JSON.stringify(`${SRC}/queue/ready-label-audit.ts`)}).then((m) => m.readRowFilingDocument())`), `${MARKER}\n`);
});

test("POSITIVE CONTROL: a project that lacks the file makes the module FAIL naming it, so the three readings above are the project's and not a default", () => {
  const { checkout, hostFile } = scratchProject();
  rmSync(join(checkout, "package.json"));
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `console.log(await (${renderedDocumentHasMarker()}))`],
    { cwd: HERE, encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: hostFile } });
  assert.notEqual(result.status, 0, "the document rendered with the project's manifest gone");
  assert.ok(result.stderr.includes(join(checkout, "package.json")), `the missing file is not named:\n${result.stderr}`);
});
