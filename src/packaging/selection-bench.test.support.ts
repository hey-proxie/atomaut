/**
 * The tree and the merges `scripts/selection-bench.ts` is measured over. `selection-bench.test.ts` holds them in memory and `selection-bench.e2e.test.ts` in a real repository.
 */

/** A leaf two tests reach, a module one test reaches, a module none does, a fixture, and on `main`. */
export const BENCH_FILES: Record<string, string> = {
  "src/leaf.ts": "export const leaf = 1;\n",
  "src/mid.ts": 'import { leaf } from "./leaf.ts";\nexport const mid = leaf;\n',
  "src/alone.ts": "export const alone = 1;\n",
  "src/fixtures/shared.ts": "export const shared = 1;\n",
  "src/direct.test.ts": 'import { leaf } from "./leaf.ts";\nleaf;\n',
  "src/deep.test.ts": 'import { mid } from "./mid.ts";\nmid;\n',
  "src/other.test.ts": "export {};\n",
  "src/last.test.ts": "export {};\n",
};

/** The acts the merges are made with, on a repository whose `main` holds `BENCH_FILES`. */
export interface BenchRepository {
  write: (path: string, text: string) => void;
  /** Commit what was written on a new branch `name` off `main`. */
  commitOn: (name: string, message: string) => void;
  /** Merge the branch `name` into `main` with a merge commit. */
  mergeIntoMain: (name: string) => void;
}

/** Three merges on `main` of `at`, oldest first: one touching `src/leaf.ts` (2 tests reach it), one only `src/alone.ts` (none does), and the manifest, which falls back. */
export function buildMerges(at: BenchRepository): void {
  merge(at, "wide", { "src/leaf.ts": "export const leaf = 2;\n" });
  merge(at, "narrow", { "src/alone.ts": "export const alone = 2;\n" });
  merge(at, "manifest", { "package.json": "{}\n" });
}

function merge(at: BenchRepository, name: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) at.write(path, text);
  at.commitOn(name, name);
  at.mergeIntoMain(name);
}
