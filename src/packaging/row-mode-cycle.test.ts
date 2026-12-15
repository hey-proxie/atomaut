/**
 * NO IMPORT CYCLE HOLDS BOTH ROW MODE AND THE TICKET SIDE (HEY-80). `check:changed` selects every test that imports a changed file at any depth, and every module of a cycle reaches every
 * other, so one edge back from row mode makes a change to any module on either side run the tests of both. It was 129 modules, and a change to one of them ran 59% of the suite.
 *
 * The graph is the one `check:changed` selects by, over the same files, so an edge here is an edge there: an import, a re-export, or a relative path in a string. A program spawned from the
 * other side is named by its command (`command-program.ts`), and what both sides read lives in a module that imports neither.
 *
 * A one-way edge can select as widely as a cycle, so the last case holds one out: row mode reads worktrees from `lib/`, not from `prune-worktrees.ts`, which also loads ticket mode's settings.
 *
 * THIS IS A TREE READER (`git ls-files`), so `check:changed` runs it on every source change.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildImporterMap, filesReaching, type ImporterMap, loadSources, type SourceText } from "../../scripts/rstest/import-graph.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { mixedCycles, type MixedCycle } from "../lib/import-cycles.ts";

/** The modules ADR 0019 names as row mode, which it retires (`docs/adr/0019-row-mode-is-retired-its-useful-parts-move-into-ticket-mode-and-plugins.md`), by the start of their paths. */
export const ROW_MODE = ["src/work-gate", "src/wake", "src/row-claim", "src/row-file", "src/decision-run/", "src/org-health", "src/org-retro", "src/trace/", "src/work-tick"] as const;
/** Ticket mode, its plugins, the board's install and host programs, and the chairman's path, by the start of their paths. */
export const TICKET_SIDE = ["src/ticket-mode/", "src/plugins/", "src/install/", "src/messaging/", "src/host-units", "plugins/", "src/host-kernel.ts", "src/host-pnpm.ts"] as const;

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const GRAPH_FILE = /^(src|plugins|scripts)\/.*\.(ts|tsx|mjs|js)$/;

const startsWithOneOf = (prefixes: readonly string[]) => (path: string): boolean => prefixes.some((prefix) => path.startsWith(prefix));

/** THE CONTROL: a graph with no edges has no cycle, so `importers` must hold an edge of each side that stays. */
function assertTheGraphHoldsEdges(importers: ImporterMap): void {
  for (const [imported, importer] of [["src/work-gate/tick/tick-decisions-and-flags.ts", "src/work-gate.ts"], ["src/messaging/converse.ts", "src/messaging/answers.ts"]]) {
    assert.ok(importers.get(imported)?.includes(importer), `the graph does not hold ${importer}'s import of ${imported}`);
  }
}

const describeCycle = ({ ticketSide, chain }: MixedCycle): string =>
  [`a cycle with row mode holds ${ticketSide.length} ticket-side module(s): ${ticketSide.join(", ")}`, `  one chain that closes it: ${chain.join(" -> ")}`].join("\n");

const { sources, importers } = readGraph();

function readGraph(): { sources: SourceText[]; importers: ImporterMap } {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, env: sandboxGitEnv(), encoding: "utf8", maxBuffer: 1 << 26 });
  const sources = loadSources(ROOT, listed.split("\n").filter((path) => GRAPH_FILE.test(path)));
  return { sources, importers: buildImporterMap(ROOT, sources) };
}

test("no import cycle holds both a row-mode module and a ticket-side module", () => {
  assertTheGraphHoldsEdges(importers);

  const cycles = mixedCycles(importers, { isRowMode: startsWithOneOf(ROW_MODE), isTicketSide: startsWithOneOf(TICKET_SIDE) });
  assert.equal(cycles.length, 0, cycles.map(describeCycle).join("\n"));
});

test("a change to a program row mode spawns still selects the launch-guard pin, which reads it by a computed path", () => {
  assert.ok(filesReaching(importers, sources, ["src/host-units.ts"]).has("src/unpark-satisfied.test.ts"));
});

test("a change to ticket mode's settings does not reach the row-mode modules that read worktrees", () => {
  const reached = filesReaching(importers, sources, ["src/ticket-mode/settings.ts"]);
  assert.ok(reached.has("src/prune-worktrees.ts"), "the control: the prune does load them");
  assert.deepEqual(["src/row-claim.ts", "src/wake/ci-class-and-spares.ts", "src/work-gate.ts"].filter((path) => reached.has(path)), []);
});
