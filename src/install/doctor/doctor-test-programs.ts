// @ts-check
/**
 * The doctor's `test programs` row (HEY-238): atomaut's own tests run `jq`, and skip with a reason when it is not on PATH (HEY-77), so a host without it stays green while those tests do not run, and a worker
 * learns of a break in `pr-review-verdict.sh` or `auto-arm.yml` from CI alone. The row is printed only on a host with a clone of atomaut, since the installed tool never runs `jq` itself. It WARNS and never fails: CI
 * runs every one of these tests, and a missing `jq` stops no run.
 *
 * A clone is atomaut's when its `package.json` names it, not by its key in `clones` (a person chooses the key) and not by its git remote (a process, and wrong on a fork). A `package.json` that is missing, unreadable
 * or invalid is "not atomaut" and never throws.
 */
import { join } from "node:path";

import type { DoctorDependencies } from "./doctor-dependencies.types.ts";
import type { PackageManifest } from "./doctor-test-programs.types.ts";
import type { Check } from "./rows/check-row.types.ts";

const PROGRAM = "jq";
const ROW = "test programs";
const PACKAGE_NAME = "atomaut";

/** The fix on Linux: the system's package manager, with the Debian and Ubuntu form named. It is a person's to run (it needs root), so the row's repair runs nothing. */
const LINUX_FIX = `install \`${PROGRAM}\` with the system's package manager (\`sudo apt-get install -y ${PROGRAM}\` on Debian and Ubuntu)`;
const MACOS_FIX = `run \`brew install ${PROGRAM}\``;

/**
 * The `test programs` row for a host with a clone of atomaut: `ok` with the path of `jq`, or a warning that says what is lost and how to mend it. No row on a host with no such clone. PURE: it reads through `dependencies`.
 * @param clones the host file's `clones`
 */
export function testProgramChecks(clones: Readonly<Record<string, string>>, dependencies: Pick<DoctorDependencies, "readFile" | "which" | "platform">): Check[] {
  if (Object.values(clones).every((path) => !isAtomautClone(path, dependencies.readFile))) return [];
  const found = dependencies.which(PROGRAM);
  if (found !== null) return [{ name: ROW, ok: true, detail: `${PROGRAM} is at ${found}`, fix: null }];
  const fix = fixOn(dependencies.platform);
  return [{
    name: ROW, ok: true, warning: true, fix,
    detail: `${PROGRAM} is not on PATH, so atomaut's tests that run it skip here and only CI runs them`,
    repair: { item: "access", says: `${fix}, as root` },
  }];
}

/**
 * The fix a package manager gives for the missing program.
 * @param platform the `platform` the host runs on: macOS uses brew, every other one the system's package manager
 */
const fixOn = (platform: NodeJS.Platform): string => (platform === "darwin" ? MACOS_FIX : LINUX_FIX);

/**
 * Whether the clone at `path` is atomaut's: its `package.json` names it. Anything unreadable counts as no.
 * @param path the clone's folder
 * @param readFile the `readFile` that reads `package.json`, which throws on a file it cannot read
 */
function isAtomautClone(path: string, readFile: DoctorDependencies["readFile"]): boolean {
  try {
    const parsed: unknown = JSON.parse(readFile(join(path, "package.json")));
    return typeof parsed === "object" && parsed !== null && (parsed as PackageManifest).name === PACKAGE_NAME;
  } catch {
    return false;
  }
}
