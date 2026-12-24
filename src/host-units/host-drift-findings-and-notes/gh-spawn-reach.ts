/**
 * Which shipped units reach a `gh` spawn, and through which files: the walk from a unit's entry points, through local imports, package scripts and shell scripts, that ends at the spawn.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { blankComments } from "../../lib/blank-comments.ts";
import { localImports } from "../../lib/local-import-closure.ts";
import { SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { entriesFromCommand, identityDeclarations, opaqueCommands, packageScripts, REPO_ROOT, RUNS_PACKAGE_SCRIPT, shellSpawnsGh, shippedUnitNames, shippedUnitText, type ShippedDeps, unitEntryPoints } from "../shipped-unit-texts-and-declarations.ts";

/**
 * A FILE THAT ASKS THE CODE HOST FOR ITS ROWS SPAWNS `gh` IN EFFECT (A11-160, step 9). No file outside `plugins/github` holds a `gh` spawn any more (`gh-call-ratchet.test.ts`), so the spawn a unit reaches is the code
 * host's: the process the plugin starts for a caller that imports `rows()` runs under the unit's own `GH_CONFIG_DIR`, and a unit that does not declare one gets the person's account all the same.
 */
const ASKS_CODE_HOST = /\bfrom\s+["'][^"']*plugins\/rows\.ts["']/;

/**
 * EVERY SHIPPED `.service` THAT SPENDS SOMEBODY'S RATE LIMIT, and whether it says whose.
 *
 * The population, exported separately from the finding, because an emptiness assertion over it passes
 * when a glob matches nothing -- so the test asserts this is non-empty and `identityDrift` is empty, and
 * a `shippedDir` typo can no longer read as compliance.
 * TWO WAYS IN, and the second is #1993's: `opaque` says whether the `gh` spawn was READ or merely
 * NOT RULED OUT. A unit whose `ExecStart` this repository cannot follow is charged for an identity on
 * the second footing, which is the only reading that does not score "we did not look" as "it is fine".
 * A unit this repository can follow is reported by what it actually reaches; the opaque command is only the fallback, not a second finding.
 * @param deps the shipped units, and the readers and paths that find them
 */
export function unitsSpendingGh(deps: ShippedDeps & {
    shippedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync;
    exists?: typeof existsSync; imports?: typeof localImports; repoRoot?: string;
    scripts?: Record<string, string>;
} = {}): { unit: string; via: string; opaque: boolean; declared: boolean; }[] {
  const { read = readFileSync, ...rest } = deps;
  return shippedUnitNames(deps)
    .filter((unit) => unit.endsWith(".service"))
    .flatMap((unit) => spendingOf(unit, { deps, read, rest }));
}

type SpendingDeps = Parameters<typeof unitsSpendingGh>[0];

function spendingOf(unit: string, { deps, read, rest }: { deps: SpendingDeps; read: typeof readFileSync; rest: Omit<SpendingDeps, "read">; }): { unit: string; via: string; opaque: boolean; declared: boolean; }[] {
  const text = String(shippedUnitText(unit, deps));
  const declared = identityDeclarations(text).length > 0;
  const reached = unitEntryPoints(text, rest)
    .map((entry) => ghSpawnReachedFrom(entry, { read, ...rest }))
    .find((hit) => hit !== null);
  const via = reached ?? opaqueCommands(text, rest)[0];
  if (!via) return [];
  return [{ unit, via, opaque: !reached, declared }];
}

/**
 * DOES STARTING THIS FILE REACH A `gh` SPAWN (OR THE CODE HOST'S, which is where it is)? Two edge kinds, because the repository uses both: local
 * imports, and an `pnpm run` of another script. `SPAWNS_GH` is IMPORTED rather than retyped -- it is the
 * one copy `acceptance-commands.ts` and `gh-token-jobs.test.ts` already share, so the spawns that make
 * a CI job need a token and the spawns that make a unit need an identity cannot drift apart.
 *
 * A `GH_TOKEN` read is deliberately NOT this question. A token is a credential; `GH_CONFIG_DIR` picks
 * which stored credential `gh` loads, so only an actual `gh` spawn can get the account wrong.
 *
 * A THIRD EDGE KIND SINCE #1998: an `ExecStart` that starts a shipped `.sh`. `SPAWNS_GH` cannot answer
 * for one -- it matches `execFileSync("gh", ...)`, and a shell script writes the word -- so a `.sh`
 * entry is read by `shellSpawnsGh` instead.
 * @param entry the string
 * @param [deps]
 * @param deps.read the read
 * @param deps.exists the exists
 * @param deps.imports the imports
 * @param deps.repoRoot the string
 * @param deps.scripts the Record
 * @returns the file whose `gh` spawn it reaches, or null
 */
export function ghSpawnReachedFrom(entry: string, { read = readFileSync, exists = existsSync,
  imports = localImports, repoRoot = REPO_ROOT, scripts = packageScripts(repoRoot) }: {
        read?: typeof readFileSync; exists?: typeof existsSync; imports?: typeof localImports;
        repoRoot?: string; scripts?: Record<string, string>;
    } = {}): string | null {
  return firstGhSpawner(entry, { read, exists, imports, repoRoot, scripts, seen: new Set() });
}

type SpawnWalk = { read: typeof readFileSync; exists: typeof existsSync; imports: typeof localImports; repoRoot: string; scripts: Record<string, string>; seen: Set<string> };

function firstGhSpawner(entry: string, walk: SpawnWalk): string | null {
  const pending = [entry];
  while (pending.length > 0) {
    const { spawner, leads } = visitForGh(pending.pop() as string, walk);
    if (spawner === null) pending.push(...leads); else return spawner;
  }
  return null;
}

type Visit = { spawner: string | null; leads: string[] };

/**
 * A shell script is a leaf: it imports nothing, so reading its text is the whole walk. The JavaScript comment stripper and spawn pattern would answer a question it is not asking.
 * @param file the file the walk has reached
 * @param walk the readers and paths of the walk, and the files it has seen
 */
function visitForGh(file: string, walk: SpawnWalk): Visit {
  if (walk.seen.has(file) || !walk.exists(file)) return { spawner: null, leads: [] };
  walk.seen.add(file);
  const text = String(walk.read(file));
  if (file.endsWith(".sh")) return { spawner: shellSpawnsGh(text) ? file : null, leads: [] };
  const code = blankComments(text);
  if (SPAWNS_GH.test(code) || ASKS_CODE_HOST.test(code)) return { spawner: file, leads: [] };
  return { spawner: null, leads: leadsFrom(file, code, walk) };
}

function leadsFrom(file: string, code: string, { imports, repoRoot, scripts, exists }: SpawnWalk): string[] {
  const imported = imports(file);
  const run = [...code.matchAll(RUNS_PACKAGE_SCRIPT)].flatMap(([, name]) => entriesFromCommand(`pnpm run ${name}`, { repoRoot, scripts, exists }));
  return [...imported, ...run];
}
