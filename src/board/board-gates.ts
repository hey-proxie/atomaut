// @ts-check
import { isShaped } from "../trace/shaped.ts";
import type { GateVerdict, RecordedGate } from "./board-gates.types.ts";
/**
 * This file reads no file and starts no process, so CI can test the selection: an import of `board-data.ts`, which spawns `gh` and `git`, would be classed as needing a token. `board-data.ts` re-exports every name, so none of its importers changes.
 */

/**
 * The banner each script prints as it starts: npm's `> <package>@<version> <script>`, and pnpm's same line with the
 * working directory appended (measured with pnpm 10.34.5), one per `pnpm run`. Without the optional tail every pnpm banner
 * went unread and a `rules:real-pages` stage was never recognised.
 */
const SCRIPT_BANNER = /^> [^\s@]+@\S+ (\S+)(?: \S.*)?$/gm;

/**
 * PURE. #429: the newest CONFORMANCE gate that actually carries a verdict a reader can be told about --
 * never the newest entry of ANY kind. Picking "newest by `at`" across every recorded kind is exactly how
 * a promotion recorded an hour after a conformance run silently replaced its verdict on the page the
 * board reads (demonstrated on this row's own issue): adding one newer entry of a DIFFERENT KIND flipped
 * the appendix from FAIL to PASS with nothing wrong in either entry. See `isConformanceGate`'s own header
 * for what a gate IS here and why `promote`/throughput/diagnostic entries never compete for this slot.
 *
 * @param gates the recorded gate runs, of any kind
 */
export function latestVerdictGate<Gate extends RecordedGate>(gates: Gate[]): Gate | null {
  const candidates = gates.filter(
    (g) => isConformanceGate(g) && worstVerdict(g.output) !== null);
  return candidates.toSorted((a, b) => Date.parse(b.at ?? "") - Date.parse(a.at ?? ""))[0]
    ?? null;
}

/**
 * PURE. #429: is this entry the KIND of gate the appendix's "Most recent conformance check result" row
 * actually means -- a conformance run on real pages, whose PASS/FAIL is a claim about the PRODUCT's own
 * accessibility conformance. Every other recorded kind answers a DIFFERENT question with its own
 * PASS/FAIL or none at all: `-e job=promote` decides which TRAINED MODEL ships (a corpus/promotion
 * decision, not a conformance one); `-e job=capture-only`/`fleet-hours` measures throughput and prints no
 * verdict line at all; an ad-hoc operational diagnostic (a fleet-access postmortem, a PDF-render refusal,
 * a runway-window measurement) is not a gate run in this sense either. #429's own demonstration is
 * exactly a `promote` PASS recorded an hour after a `rules-real-pages` FAIL displacing it on the appendix
 * -- BOTH carry a verdict, so "does it carry a verdict" alone is necessary but not sufficient, which is
 * why this exists as its own, narrower question rather than folding into `worstVerdict`.
 *
 * `job=rules-real-pages` NAMED DIRECTLY rather than inferred, because inferring "conformance" from
 * anything else recorded on an entry (its note, its output's wording) risks being the exact wrong-taxonomy
 * mistake this row's own "What this row is NOT" warns against. The job name is this project's own stable
 * identifier for the one check that scores real pages against the shipped rules -- `ansible/lab-job.yml`'s
 * own catalogue -- and is a fact about WHICH CHECK RAN, not an interpretation of what it said.
 *
 * #1539: THE RELEASE GATE RUNS THE SAME CHECK AS ITS STAGE 11, and a record of that stage is the same reading. On
 * 2026-09-14 the lab release gate at `8efe61c413ba` read `PASS — all 86 of 86` in stage 11 (`rules:real-pages`),
 * recorded as `-e job=release-gate`, and this slot could not select it: a release-gate PASS would have lost to an
 * older standalone `rules-real-pages` FAIL had no separate run followed. It counts when its output is EXACTLY that
 * one stage -- see `isRulesRealPagesStage`.
 *
 * The name must end at whitespace or the end of the command, not at a word boundary: `rules-real-pages-update` rewrites the baseline and must not count as the conformance job. A quoted job name is the same job.
 *
 * @param entry the recorded gate entry
 */
export function isConformanceGate(entry: unknown): boolean {
  const gate: RecordedGate = isShaped<RecordedGate>(entry) ? entry : {};
  return /(?:^|\s)-e\s+job=(["']?)rules-real-pages\1(?=\s|$)/.test(String(gate.command ?? ""))
    || (/(?:^|\s)-e\s+job=(["']?)release-gate\1(?=\s|$)/.test(String(gate.command ?? ""))
      && isRulesRealPagesStage(gate.output));
}

/**
 * PURE. #1539: is this output ONE `rules:real-pages` stage and nothing else?
 *
 * Read from the script banner -- WHICH SCRIPT RAN, the same kind of fact the job name above is -- never from the
 * verdict's wording. Exactly one banner, and it names `rules:real-pages` (the whole name, so
 * `rules:real-pages-update` is not it). A whole multi-stage journal is refused rather than read: the appendix
 * renders `worstVerdict` over the ENTIRE output, so another stage's FAIL would be printed as the conformance
 * result. Keeping the slot on an older standalone reading is the safe direction; mislabelling is not.
 *
 * @param output the text the gate printed, read for its script banners
 */
export function isRulesRealPagesStage(output: string | undefined): boolean {
  const scripts = String(output).matchAll(SCRIPT_BANNER).map((m) => m[1]).toArray();
  return scripts.length === 1 && scripts[0] === "rules:real-pages";
}

/** The single worst verdict a gate printed, or null when it printed none.
 *
 * @param gateOutput the text the gate printed
 */
export function worstVerdict(gateOutput: string | undefined) {
  const order: Record<string, number> = { PASS: 0, INCONCLUSIVE: 1, BLOCKED: 2, FAIL: 3 };
  const all = gateVerdicts(gateOutput);
  if (all.length === 0) return null;
  let worst = all[0];
  for (const v of all) if (order[v.verdict] > order[worst.verdict]) worst = v;
  return worst;
}

/** The verdicts a gate PRINTED, quoted from its own output and never retyped.
 *
 * THE BOARD'S DOCUMENT COULD NOT SAY WHETHER A CHECK PASSED. `board-report.ts` prints the gate's whole
 * output verbatim into the GitHub edition; the PDF quoted only the COMMAND and the capture spread. So the
 * two editions would have disagreed about whether a check passed, and the silent one is the one the board
 * reads -- found 2026-09-07, the day before the first FAIL was due to be recorded.
 *
 * Quoted, never classified. A gate states its own verdict in its own sentence; this returns those
 * sentences. Deciding whether a FAIL blocks anything is a JUDGEMENT and is not derivable from the output,
 * which is why `note` on the entry carries it and why an unexplained FAIL renders as unexplained rather
 * than as an opinion this file invented.
 *
 * @param gateOutput the text the gate printed
 */
export function gateVerdicts(gateOutput: string | undefined) {
  const lines = String(gateOutput).split("\n");
  const found: GateVerdict[] = [];
  for (const raw of lines) {
    const verdict = verdictOn(raw.trim());
    if (verdict) found.push(verdict);
  }
  return found;
}

function verdictOn(line: string): GateVerdict | null {
  const match = /^(?:[A-Za-z: ]{0,24}?\b)?(PASS|FAIL|BLOCKED|INCONCLUSIVE)\b\s*(?:[—-]\s*(.*))?$/.exec(line);
  return match ? { verdict: match[1], line } : null;
}
