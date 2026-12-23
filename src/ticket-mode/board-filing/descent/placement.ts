// @ts-check
/**
 * Where a finding stands among those before it (HEY-324), decided at the point of filing: declined by its finder's Decisions, or filed with its line of descent, and parked in the backlog when from the second generation on it is about
 * what its parent is about. Every read is of the tracker as the pass has it, and THROWS when the tracker cannot be asked: nothing is filed on a guess.
 */
import { decliningSentence } from "./declined.ts";
import { type LineReads, lineOf } from "./line.ts";
import { isSameSubject, type Text } from "./subject.ts";

/** A ticket as placing reads it. */
export type ReadTicket = Readonly<{ title: string; description: string }>;

export type PlacementReads = Readonly<{ descent: LineReads["descent"]; read: (key: string) => Promise<ReadTicket | null> }>;

/** A finding to place: its words, the run that found it, whether it keeps today's way, and whether a person released it. */
export type Placed = Text & Readonly<{ runKey: string; exempt: boolean; released: boolean }>;

/** What a filed ticket is recorded with. */
export type Placement = Readonly<{ line: readonly string[]; parked: boolean; exempt: boolean }>;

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
  const { line } = each.reduce((best, placed) => (placed.line.length < best.line.length ? placed : best));
  return { line, parked: each.every(({ parked }) => parked), exempt: each.some(({ exempt }) => exempt) };
}

/**
 * Where one finding stands: from the second generation on, about its parent's subject, it is parked. One that keeps today's way does not wait for the tracker: its line is then its run alone.
 * @param reads the ledger's lines and the tracker
 * @param finding what a run found
 */
async function placeOne(reads: PlacementReads, finding: Placed): Promise<Placement> {
  const walked = lineOf(reads, finding.runKey);
  const line = await (finding.exempt ? walked.catch(() => [finding.runKey]) : walked);
  const parent = finding.exempt || line.length < 2 ? null : await reads.read(finding.runKey);
  return { line, parked: parent !== null && isSameSubject(finding, parent), exempt: finding.exempt };
}

