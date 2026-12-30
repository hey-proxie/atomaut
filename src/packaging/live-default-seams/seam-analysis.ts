/**
 * The AST analysis behind the live default seam guard: every defaulted spawn seam of the tool's scripts, whether it is live, the carriers that reach a live seam, and every test call that reaches one uninjected.
 */
import { seamsOf } from "./declared-seams.ts";
import { directSpends, propagateSpends, spendKey } from "./gh-spending.ts";
import { modulesOf } from "./module-functions.ts";
import type { Seam, SeamSources } from "./seam-analysis.types.ts";
import { findCarriers, findTestCalls } from "./uninjected-calls.ts";

/**
 * THE ANALYSIS, pure over the sources it is handed: every seam and whether it is live, every carrier, and every
 * test call that reaches a live seam without injecting it.
 * @param options the sources the analysis reads
 * @param options.scripts the tool's scripts
 * @param options.tests the tool's test files
 */
export function liveSeamFindings({ scripts, tests }: SeamSources) {
  const modules = modulesOf(scripts);
  const list = modules.values().toArray();
  const seams = list.flatMap((module_) => seamsOf(modules, module_));
  const spends = propagateSpends(modules, directSpends(list));
  classifySeams(seams, spends);
  const live = seams.filter((s) => s.live);
  const carriers = findCarriers(modules, live);
  return { seams, live, carriers, ...findTestCalls({ tests, modules, live, carriers }) };
}

function classifySeams(seams: Seam[], spends: Set<string>): void {
  for (const seam of seams) {
    seam.reach = reachAfterSpends(seam, spends);
    seam.live = spends.has(spendKey(seam.file, seam.fn, seam.key)) || seam.reach === "machine";
  }
}

/**
 * A seam that spends gh is a gh seam, whatever else its default reaches, so the tree's "no live gh seam" assertion still sees it.
 * @param seam the seam, whose reach is kept unless it spends gh
 * @param spends the names that spend gh, by {@link spendKey}
 * @returns the seam's reach once spending is known
 */
function reachAfterSpends(seam: Seam, spends: Set<string>): Seam["reach"] {
  return spends.has(spendKey(seam.file, seam.fn, seam.key)) ? "gh" : seam.reach;
}
