/** Test support: the comparison of a copy with the toolchain's module, which the unit file and the end-to-end file of the toolchain copy check share. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { LIB, TOOLCHAIN, call, closureOf, fixtures, put, scratch, type Context, type Module } from "./copy-check-fixture.ts";

type Outcome = { value: unknown } | { threw: string };
export type Probes = Record<string, Array<(module: Module, ctx: Context) => unknown>>;
type Sides = { reference: Module; copy: Module; probes: Probes; ctx: Context };

export function assertReplacementReported({ stem, name, reference, probes }: { stem: string; name: string; reference: Module; probes: Probes }): void {
  const drifted = { ...reference, [name]: typeof reference[name] === "function" ? () => "drifted" : { drifted: true } };
  const reported = compare({ reference, copy: drifted, probes, ctx: fixtures() });
  assert.ok(reported.some((line) => line.startsWith(`${name} probe `)), `replacing ${stem}.${name} was not reported by a probe of ${name}: ${JSON.stringify(reported)}`);
}

/**
 * Every way `copy` differs from `reference`: the exported names, then each probe's outcome. Empty means no drift.
 * @param sides the modules and probes compared
 * @param sides.reference the toolchain's module, the answer the copy must match
 * @param sides.copy the copy under test
 * @param sides.probes the probes run on both modules
 * @param sides.ctx the fixtures the probes read
 */
export function compare(sides: Sides): string[] {
  const probed = Object.entries(sides.probes).flatMap(([name, runs]) => runs.flatMap((run, index) => probeDifference(sides, { name: `${name} probe ${index}`, run })));
  return [...exportDifferences(sides), ...probed];
}

function exportDifferences({ reference, copy, probes }: Sides): string[] {
  const left = Object.keys(reference).sort();
  const right = Object.keys(copy).sort();
  const listed = JSON.stringify(left) === JSON.stringify(right) ? [] : [`exports differ: toolchain [${left}] vs copy [${right}]`];
  return [...listed, ...[...new Set([...left, ...right])].filter((name) => !(name in probes)).map((name) => `${name} is exported and has no probe`)];
}

function probeDifference({ reference, copy, ctx }: Sides, probe: { name: string; run: Probes[string][number] }): string[] {
  const want = outcomeOf(() => probe.run(reference, ctx));
  const got = outcomeOf(() => probe.run(copy, ctx));
  return sameOutcome(got, want) ? [] : [`${probe.name}: toolchain ${JSON.stringify(want)} vs copy ${JSON.stringify(got)}`];
}

function sameOutcome(got: Outcome, want: Outcome): boolean {
  try {
    assert.deepEqual(got, want);
    return true;
  } catch {
    return false;
  }
}

function outcomeOf(run: () => unknown): Outcome {
  try {
    return { value: run() };
  } catch (error) {
    return { threw: error instanceof Error ? error.message : String(error) };
  }
}

/** The calls `changed-files` is probed with, each of which runs git. */
export function changedFilesProbes(): Probes {
  const run = (range: string[], options: Record<string, unknown> = {}) => (m: Module, ctx: Context) => call(m, "changedFiles", range, { repoRoot: ctx.repo, ...options });
  return { changedFiles: [...rangeProbes(run), (m, ctx) => call(m, "changedFiles", ["HEAD~1", "HEAD"], { repoRoot: join(ctx.dir, "no-such-repository") })] };
}

function rangeProbes(run: (range: string[], options?: Record<string, unknown>) => Probes[string][number]): Probes[string] {
  return [
    run(["origin/main...HEAD"]), run(["origin/main", "HEAD"]), run(["HEAD~1", "HEAD"]), run(["HEAD~1", "HEAD"], { pathspec: ["packages"] }),
    run(["HEAD~1", "HEAD"], { pathspec: ["scripts", "tools"] }), run(["HEAD", "HEAD"]), run(["HEAD~1", "HEAD"], { pathspec: [] }),
  ];
}

/** The exports a copy spells by the lint rules' names, each with the toolchain's name for it: the comparison is by the toolchain's. */
const TOOLCHAIN_NAMES: Readonly<Record<string, string>> = { sandboxGitEnvironment: "sandboxGitEnv" };

const importFile = async (path: string): Promise<Module> => {
  const copy: Module = await import(pathToFileURL(path).href);
  return Object.fromEntries(Object.entries(copy).map(([name, value]) => [TOOLCHAIN_NAMES[name] ?? name, value]));
};
export const toolchainModule = async (stem: string): Promise<Module> => import(`${TOOLCHAIN}/lib/${stem}`);
export const copyModule = async (stem: string): Promise<Module> => importFile(join(LIB, `${stem}.ts`));

/** A copy of the real `stem` source and the files it imports, laid out as in `src/lib`, with `edit` applied to the stem's own text. */
export async function alteredCopy(stem: string, edit: (text: string) => string): Promise<Module> {
  const root = scratch("altered");
  put(join(root, "package.json"), '{ "type": "module" }\n');
  for (const file of closureOf([join(LIB, `${stem}.ts`)])) assertAndLayOut({ root, stem, file, edit });
  return importFile(join(root, "lib", `${stem}.ts`));
}

function assertAndLayOut({ root, stem, file, edit }: { root: string; stem: string; file: string; edit: (text: string) => string }): void {
  assert.ok(!relative(LIB, file).startsWith(".."), `${stem} imports ${file}, outside src/lib: the altered copy cannot be laid out beside it`);
  const text = readFileSync(file, "utf8");
  put(join(root, "lib", relative(LIB, file)), file === join(LIB, `${stem}.ts`) ? edit(text) : text);
}
