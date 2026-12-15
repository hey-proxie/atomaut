/**
 * NO IMPORT CYCLE HOLDS BOTH ROW MODE AND THE TICKET SIDE (HEY-80). `check:changed` selects every test that imports a changed file at any depth, and every module of a cycle reaches every
 * other, so one edge back from row mode makes a change to any module on either side run the tests of both. It was 129 modules, and a change to one of them ran 59% of the suite.
 *
 * The graph is the one `check:changed` selects by, over the same files, so an edge here is an edge there: an import, a re-export, or a relative path in a string. A program spawned from the
 * other side is named by its command (`command-program.ts`), and what both sides read lives in a module that imports neither.
 *
 * A one-way edge can select as widely as a cycle, so one case holds one out: row mode reads worktrees from `lib/`, not from `prune-worktrees.ts`, which also loads ticket mode's settings.
 *
 * AND THE OTHER WAY, ADR 0019'S CLOSURE GUARD (HEY-91): what the ticket side reaches in row mode. The cut seams ({@link CLOSED}) reach no row-mode module at any depth; every other import of
 * row mode that the ticket side reaches is listed in {@link KNOWN_SEAMS}, which only shrinks. Both walk the runtime graph: a test, a fixture or a fake is no entry.
 *
 * THIS IS A TREE READER (`git ls-files`), so `check:changed` runs it on every source change.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildImporterMap, filesReaching, type ImporterMap, loadSources, readImportsOf, type SourceText } from "../../scripts/rstest/import-graph.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { chainToRowMode, mixedCycles, rowModeEdges, seamDrift, type MixedCycle } from "../lib/import-cycles.ts";

/** The modules ADR 0019 names as row mode, which it retires (`docs/adr/0019-row-mode-is-retired-its-useful-parts-move-into-ticket-mode-and-plugins.md`), by the start of their paths. */
export const ROW_MODE = ["src/work-gate", "src/wake", "src/row-claim", "src/row-file", "src/decision-run/", "src/org-health", "src/org-retro", "src/trace/", "src/work-tick"] as const;
/** Ticket mode, its plugins, the board's install and host programs, and the chairman's path, by the start of their paths. */
export const TICKET_SIDE = ["src/ticket-mode/", "src/plugins/", "src/install/", "src/messaging/", "src/host-units", "plugins/", "src/host-kernel.ts", "src/host-pnpm.ts"] as const;

/** The seams already cut: these files, and every runtime file of these directories, reach no row-mode module at any depth. */
const CLOSED = ["src/ticket-mode/reviewer-port.ts", "src/ticket-mode/reviewer-gate/", "src/plugins/reviewing-gate.ts", "src/plugins/reviewing-helpers.ts", "plugins/atomic-reviewer/"] as const;
/** Every import of row mode the ticket side still reaches, with what removes it. A line leaves this list in the pull request that cuts its seam, and no line joins it. */
const KNOWN_SEAMS: Readonly<Record<string, string>> = {
  "src/account-limit.ts -> src/org-health/fleet-build-readings.ts": "HEY-91 step 2",
  "src/account-limit.ts -> src/work-gate/causes/pr-ejected.ts": "HEY-91 step 2",
  "src/account-limit.ts -> src/work-gate/vocabulary.ts": "HEY-91 step 2",
  "src/messaging/converse.ts -> src/wake/seat-reset.ts": "HEY-91 step 2",
  "src/prompt-session.ts -> src/wake/exit-and-limits.ts": "HEY-91 step 2",
  "src/prompt-session.ts -> src/wake/fyi-delivery-and-limits.ts": "HEY-91 step 2",
  "src/prompt-session.ts -> src/wake/fyi-queue.ts": "HEY-91 step 2",
  "src/prompt-session.ts -> src/wake/merge-queue-wait.ts": "HEY-91 step 2",
  "src/prompt-session.ts -> src/wake/reviewer-tokens-and-checkouts.ts": "HEY-91 step 2",
  "src/prompt-session.ts -> src/wake/seat-reset.ts": "HEY-91 step 2",
  "src/messaging/watch.ts -> src/org-health/claim-and-tick-readings.ts": "ADR 0019 step 2",
  "src/messaging/watch.ts -> src/org-health/fleet-build-readings.ts": "ADR 0019 step 2",
  "src/ticket-mode/outcomes/prices-config.ts -> src/trace/prices.ts": "ADR 0019 step 3",
  "src/ticket-mode/outcomes/reviewer-tokens.ts -> src/trace/codex-turns.ts": "ADR 0019 step 3",
  "src/ticket-mode/outcomes/rollup.ts -> src/trace/prices.ts": "ADR 0019 step 3",
  "src/ticket-mode/outcomes/round-tokens.ts -> src/trace/tokens.ts": "ADR 0019 step 3",
  "src/seat-drain.ts -> src/wake/exit-and-limits.ts": "follow-up: the wake delivery behind seat-drain",
  "src/seat-drain.ts -> src/wake/fyi-queue.ts": "follow-up: the wake delivery behind seat-drain",
  "src/seat-drain.ts -> src/wake/merge-queue-wait.ts": "follow-up: the wake delivery behind seat-drain",
  "src/seat-drain.ts -> src/wake/pull-request-spawn-orders.ts": "follow-up: the wake delivery behind seat-drain",
  "src/seat-drain.ts -> src/wake/seat-reset.ts": "follow-up: the wake delivery behind seat-drain",
  "src/seat-drain.ts -> src/wake/session-endings.ts": "follow-up: the wake delivery behind seat-drain",
  "src/ticket-mode/operator/order.ts -> src/decision-run/run.ts": "follow-up: the operator's order runs a decision",
  "src/pr-open.ts -> src/org-health/fleet-build-readings.ts": "follow-up: pr-open, reached from ticket mode's local review",
  "src/pr-open.ts -> src/row-file/issue-body-and-region-checks.ts": "follow-up: pr-open, reached from ticket mode's local review",
  "src/found-by-chairman.ts -> src/org-retro/journal-stats-and-verdicts.ts": "follow-up: pr-open, reached from ticket mode's local review",
};
/** A test, a test's support, a fixture or a fake: not part of the runtime graph, so no walk starts there. */
const NOT_RUNTIME = /\.test\.|(?:^|\/)(?:fixtures|fakes)\/|-fixture\.ts$|(?:^|\/)fake-[^/]*$/;

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const GRAPH_FILE = /^(src|plugins|scripts)\/.*\.(ts|tsx|mjs|js)$/;

const startsWithOneOf = (prefixes: readonly string[]) => (path: string): boolean => prefixes.some((prefix) => path.startsWith(prefix));
const isRowMode = startsWithOneOf(ROW_MODE);

/** One edge of each side that stays, as `[imported, importer]`. */
const CONTROL_EDGES = [["src/work-gate/tick/tick-decisions-and-flags.ts", "src/work-gate.ts"], ["src/messaging/converse.ts", "src/messaging/answers.ts"]] as const;

/** One graph both ways round: `importers` maps each file to what imports it, `forward` to what it imports. */
interface Graphs {
  importers: ImporterMap;
  forward: ReadonlyMap<string, string[]>;
}

/** THE CONTROL: a graph with no edges has no cycle and no seam, so `importers` and `forward` must each hold {@link CONTROL_EDGES}. */
function assertTheGraphHoldsEdges({ importers, forward }: Graphs): void {
  for (const [imported, importer] of CONTROL_EDGES) {
    assert.ok(importers.get(imported)?.includes(importer), `the graph does not hold ${importer}'s import of ${imported}`);
    assert.ok(forward.get(importer)?.includes(imported), `the forward graph does not hold ${importer}'s import of ${imported}`);
  }
}

const describeCycle = ({ ticketSide, chain }: MixedCycle): string =>
  [`a cycle with row mode holds ${ticketSide.length} ticket-side module(s): ${ticketSide.join(", ")}`, `  one chain that closes it: ${chain.join(" -> ")}`].join("\n");

const graphs = readGraph();
const { sources, importers, forward } = graphs;

function readGraph(): Graphs & { sources: SourceText[] } {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, env: sandboxGitEnv(), encoding: "utf8", maxBuffer: 1 << 26 });
  const sources = loadSources(ROOT, listed.split("\n").filter((path) => GRAPH_FILE.test(path)));
  const forward = new Map(sources.map((source) => [source.path, readImportsOf(ROOT, source)]));
  return { sources, importers: buildImporterMap(ROOT, sources), forward };
}

test("no import cycle holds both a row-mode module and a ticket-side module", () => {
  assertTheGraphHoldsEdges(graphs);

  const cycles = mixedCycles(importers, { isRowMode, isTicketSide: startsWithOneOf(TICKET_SIDE) });
  assert.equal(cycles.length, 0, cycles.map(describeCycle).join("\n"));
});

test("the reviewer gate and its port reach no row-mode module at any depth", () => {
  assertTheGraphHoldsEdges(graphs);
  const entries = CLOSED.map((prefix) => [...forward.keys()].filter((path) => path.startsWith(prefix) && !NOT_RUNTIME.test(path)));
  assert.deepEqual(CLOSED.filter((_, at) => entries[at].length === 0), [], "no file of the tree is under these entries, so nothing was walked from them");

  const chains = entries.flat().flatMap((entry) => chainToRowMode(forward, entry, isRowMode)?.join(" -> ") ?? []);
  assert.deepEqual(chains, [], `these chains reach row mode:\n${chains.join("\n")}`);
});

test("the ticket side reaches row mode only through a listed seam, and every listed seam is still there", () => {
  assertTheGraphHoldsEdges(graphs);
  const onTicketSide = startsWithOneOf(TICKET_SIDE);
  const edges = rowModeEdges(forward, { isRowMode, isTicketSide: (path) => onTicketSide(path) && !NOT_RUNTIME.test(path) });

  const { unlisted, cut } = seamDrift(edges, Object.keys(KNOWN_SEAMS));
  assert.deepEqual(unlisted, [], "new seams from the ticket side into row mode: move what they take out of row mode (ADR 0019), and do not list them");
  assert.deepEqual(cut, [], "these seams are cut: take their lines out of KNOWN_SEAMS");
});

test("a change to a program row mode spawns still selects the launch-guard pin, which reads it by a computed path", () => {
  assert.ok(filesReaching(importers, sources, ["src/host-units.ts"]).has("src/unpark-satisfied.test.ts"));
});

test("a change to ticket mode's settings does not reach the row-mode modules that read worktrees", () => {
  const reached = filesReaching(importers, sources, ["src/ticket-mode/settings.ts"]);
  assert.ok(reached.has("src/prune-worktrees.ts"), "the control: the prune does load them");
  assert.deepEqual(["src/row-claim.ts", "src/wake/ci-class-and-spares.ts", "src/work-gate.ts"].filter((path) => reached.has(path)), []);
});
