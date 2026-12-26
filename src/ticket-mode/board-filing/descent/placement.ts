// @ts-check
/**
 * Where a finding stands among those before it (HEY-324), decided at the point of filing: declined by its finder's Decisions, or filed with its line of descent, and parked in the backlog when from the second generation on it is about
 * what its parent is about. Every read is of the tracker as the pass has it, and THROWS when the tracker cannot be asked: nothing is filed on a guess.
 */
import { decliningSentence } from "./declined.ts";
import { lineOf } from "./line.ts";
import type { Placed, Placement, PlacementReads } from "./placement.types.ts";
import { isSameSubject } from "./subject.ts";

/**
 * The sentence that declines `finding`, or null. A released finding and one that keeps today's way are never declined.
 * @param reads the tracker
 * @param finding what a run found, and how it stands
 */
export async function declineOf(reads: PlacementReads, finding: Placed): Promise<string | null> {
  if (finding.released || finding.exempt) return null;
  const parent = await reads.read(finding.runKey);
  return parent === null ? null : decliningSentence(parent.description, finding);
}

/**
 * Where the ticket filed for `findings` stands: parked only if every one of them would be, with the line of the one of the lowest generation.
 * @param reads the ledger's lines and the tracker
 * @param findings the findings filed as one ticket, at least one
 */
export async function placementOf(reads: PlacementReads, findings: readonly Placed[]): Promise<Placement> {
  const each: Placement[] = [];
  for (const finding of findings) each.push(await placeOne(reads, finding));
  let line = each[0]!.line;
  for (const placed of each) if (placed.line.length < line.length) line = placed.line;
  return { line, parked: each.every(({ parked }) => parked), exempt: each.some(({ exempt }) => exempt) };
}

/**
 * Where one finding stands: from the second generation on, about its parent's subject, it is parked. One that keeps today's way does not wait for the tracker: its line is then its run alone.
 * @param reads the ledger's lines and the tracker
 * @param finding what a run found
 */
async function placeOne(reads: PlacementReads, finding: Placed): Promise<Placement> {
  const line = await lineOfFinding(reads, finding);
  const parent = finding.exempt || line.length < 2 ? null : await reads.read(finding.runKey);
  return { line, parked: parent !== null && isSameSubject(finding, parent), exempt: finding.exempt };
}

/**
 * The line of `finding`: an exempt finding keeps its run alone when its line cannot be read. THROWS what `lineOf` throws for a finding that is not exempt.
 * @param reads the ledger's lines and the tracker
 * @param finding what a run found
 */
async function lineOfFinding(reads: PlacementReads, finding: Placed): Promise<string[]> {
  return finding.exempt ? keptLineOf(reads, finding.runKey) : lineOf(reads, finding.runKey);
}

/**
 * The line of an exempt finding's run: the run alone when its line cannot be read.
 * @param reads the ledger's lines and the tracker
 * @param runKey the run's ticket key
 */
async function keptLineOf(reads: PlacementReads, runKey: string): Promise<string[]> {
  try {
    return await lineOf(reads, runKey);
  } catch {
    return [runKey];
  }
}

