/**
 * Hands a row-file test file the facts its routing and filing cases read and the runner's fixture project lacks: declared shared resources, one tracker, and a checkout that tracks `packages/`.
 * The tool fixes the project when it is loaded, so a file imports this before anything else, and this imports nothing that loads the project.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";

/** The patterns the routing cases name. A `named` one is a thing a test may also name in prose; the others are invocations. */
const RESOURCES = [
  { pattern: String.raw`\bfleet:`, reason: "reaches the fleet -- a GitHub runner has no Windows worker" },
  { pattern: String.raw`\blab:`, reason: "reaches the lab -- a GitHub runner has no lab host" },
  { pattern: String.raw`\bsystemctl\b`, reason: "drives systemd on the control host, which only `orchestrator` reaches", named: true },
  { pattern: String.raw`\bsystemd\b`, reason: "installs or reads a systemd unit on the control host", named: true },
  { pattern: "A11Y_PVE_KEY", reason: "uses the Proxmox key", named: true },
  { pattern: "A11Y_CORPUS_REMOTE", reason: "reads or writes the corpus backup", named: true },
  { pattern: String.raw`\bon the lab\b`, reason: "runs on the lab", named: true },
];

const TRACKED = ["docs/lane-ownership.json", "packages/lab/src/packaging/row-file/row-file.ts", "scripts/git-hooks/pre-commit", "package.json"];

const directory = mkdtempSync(join(tmpdir(), "row-file-declared-"));
cpSync(fileURLToPath(new URL("../fixtures/project-tree", import.meta.url)), directory, { recursive: true });

const declarationFile = join(directory, ".agent-org/project.json");
const declaration = JSON.parse(readFileSync(declarationFile, "utf8"));
declaration.vocabulary.resources = RESOURCES;
const onlyHomeTracker = declaration.tracker.slice(0, 1);
declaration.tracker = onlyHomeTracker;
writeFileSync(declarationFile, JSON.stringify(declaration));

const hostFile = join(directory, ".agent-org/host.json");
writeFileSync(hostFile, readFileSync(hostFile, "utf8").replaceAll("@@PROJECT@@", () => directory));
process.env.ATOMAUT_HOST = hostFile;

/** What `git ls-tree --name-only <ref> -- <top>` prints for {@link TRACKED}: `top` where it holds a tracked file. */
const rootEntry = (top: string): string => (TRACKED.some((path) => path.startsWith(`${top}/`)) ? `${top}\n` : "");

/**
 * Answers what git is asked of this checkout, and no other program. No Region path the cases name is a tracked folder, so what lies under one is empty.
 * The root-file listing answers as git does where there is no repository.
 */
const restore = standInForFile(({ file, args }) => {
  if (file !== "git") return undefined;
  if (args.join(" ") === "ls-files") return { stdout: TRACKED.map((path) => `${path}\n`).join("") };
  if (args[0] === "ls-files") return { stdout: "" };
  if (args.includes("--name-only")) return { stdout: rootEntry(args.at(-1) ?? "") };
  return args.includes("ls-tree") ? { status: 128 } : undefined;
});

/** Removes the folder before it restores, because `restore` throws for a program nobody answered. */
const cleanUp = (): void => {
  rmSync(directory, { recursive: true, force: true });
  restore();
};
after(cleanUp);
