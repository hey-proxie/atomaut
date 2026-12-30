/** Whether a package that another imports by name can be left with no `dist` after an install. */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { PackagesNamedIn, WorkspacePackage } from "./distribution-trap.types.ts";

/**
 * A package can only be exposed when the root's own prepare stops building every package: the guarantee is one global one, not one per package.
 * @param repositoryRoot the repository root whose packages are checked
 */
export function distributionTrapReport(repositoryRoot: string) {
  const packages = workspacePackages(repositoryRoot);
  const needed = packagesImportedByName(repositoryRoot, packages);
  const protectedByRoot = rootPrepareBuildsEverything(repositoryRoot);
  const exposed = protectedByRoot ? [] : packages.filter((p) => needed.has(p.name) && p.rootExportsDist);
  return { checked: packages.length, importedByOthers: needed.size, exposed, protectedByRoot };
}

/**
 * Every workspace package name, and whether its OWN root export actually resolves into `dist/` at all --
 * read from each package's own package.json under `packages/`, never hand-listed. The second field
 * matters: `nvda-worker`'s bare import resolves through `exports["."]` straight to `src/index.mjs`
 * (ADR 0031, no build step by design), so it needs no install-time build guarantee at all -- flagging it
 * on "resolves into dist/" alone was this check's own first false positive.
 * @param repositoryRoot the repository root whose `packages/` directory is read
 */
export function workspacePackages(repositoryRoot: string) {
  const directory = join(repositoryRoot, "packages");
  const directoriesWithPackageJson = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(directory, entry.name, "package.json")));
  return directoriesWithPackageJson.map((entry) => {
    const packageJson = JSON.parse(readFileSync(join(directory, entry.name, "package.json"), "utf8"));
    const rootExport = packageJson.exports?.["."] ?? packageJson.main ?? "";
    const isRootExportsDistribution = /(^|\/)dist\//.test(typeof rootExport === "string" ? rootExport : JSON.stringify(rootExport));
    return { dir: entry.name, name: packageJson.name, rootExportsDist: isRootExportsDistribution };
  });
}

/** Does the REPO ROOT's own `prepare` script build every workspace package? #168: per-package
 * `prepare: tsc --build` scripts used to provide the "dist/ exists after a plain pnpm install" guarantee
 * this check verifies -- and they RACED against each other during `pnpm install`, because three packages
 * (`cli`, `judge`, `scorer`) all reference `evidence` in their own `tsconfig.json`, so npm firing all
 * five workspaces' `prepare` scripts at once could start multiple CONCURRENT `tsc --build` processes all
 * writing to `packages/evidence/dist/*` -- reproducing exactly `ci/ts`'s "wcag.d.ts is not a module"
 * symptom, a declaration file caught mid-write by a second process. The guarantee now comes from ONE
 * place instead: the root's own `prepare` (which npm also runs automatically on `pnpm install`, the
 * identical lifecycle hook, just at the top level rather than per-workspace) runs the SAME coordinated
 * `tsc --build` `pnpm run build` already uses everywhere else -- one process, so there is nothing left to
 * race with itself.
 * @param repositoryRoot the repository root whose own `package.json` is read
 */
export function rootPrepareBuildsEverything(repositoryRoot: string) {
  const packageJson = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8"));
  const prepare = packageJson.scripts?.prepare ?? "";
  const build = packageJson.scripts?.build ?? "";
  return Boolean(build) && (prepare.includes("pnpm run build") || prepare.includes(build));
}

/**
 * Which packages are imported by their BARE root specifier (`from "@a11ign/name"`, no subpath)
 * from source elsewhere in the repo -- that is the shape CLAUDE.md's own dist-resolution incident was
 * about, because a bare specifier resolves through the package's `exports`/`main` field, which for a
 * TypeScript package points into `dist/`. A SUBPATH specifier -- shaped like `@a11ign/lab/src/x.mjs`
 * or `@a11ign/screenreader-worker/error-text` -- is deliberately excluded: this repo uses that shape specifically
 * to reach raw `.mjs` source with no build step at all (ADR 0031), so flagging it would be a false
 * positive -- checked against the real repo while building this, which is what found the false positives
 * a cruder "does the name appear" search produced first.
 * An exit of 1 from `git grep` means nothing matched, an empty result rather than an error.
 * @param repositoryRoot the repository root that is searched
 * @param packages the workspace packages whose bare names are searched for
 */
export function packagesImportedByName(repositoryRoot: string, packages: WorkspacePackage[]) {
  const bareQuoted = packages.map((p) => `from "${p.name}"`);
  const grepArguments = ["grep", "-l", "-F", ...bareQuoted.flatMap((pattern) => ["-e", pattern])];
  const rgOut = filesMatchingGrep(repositoryRoot, grepArguments);
  return packagesNamedIn({ repoRoot: repositoryRoot, packages, rgOut });
}

function filesMatchingGrep(repositoryRoot: string, grepArguments: string[]): string[] {
  try {
    return execFileSync("git", grepArguments, { cwd: repositoryRoot, encoding: "utf8", env: sandboxGitEnvironment() }).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function packagesNamedIn({ repoRoot, packages, rgOut }: PackagesNamedIn): Set<string> {
  const needed: Set<string> = new Set();
  for (const packageJson of packages) {
    const pattern = `from "${packageJson.name}"`;
    if (rgOut.some((f) => !f.startsWith(`packages/${packageJson.dir}/`)
      && readFileSync(join(repoRoot, f), "utf8").includes(pattern))) {
      needed.add(packageJson.name);
    }
  }
  return needed;
}
