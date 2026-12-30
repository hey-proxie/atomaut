/**
 * THE FUNNELS THAT PUT THE CORE IN EVERY TEST'S CLOSURE STAY CUT (HEY-154). `check:changed` selects every test that imports a changed file at any depth, so one import from a module that
 * a thousand tests load into a module that loads most of the core makes a change to any of that core select a thousand tests. The median share of the suite a merged pull request selects
 * was 65% before these cuts (`node scripts/check-changed/selection-bench.ts --merges 40`), and these are the edges that did it:
 *
 * - `src/plugins/active.ts` and `src/plugins/fakes/dependencies.ts` (every plugin's test) reached the reviewer gate through `reviewing-gate.ts`: the process that loads plugins now hands the gate itself,
 *   and a test's fake hands none.
 * - the reviewer gate reached row mode (`src/claim-stall/`, `src/plugins/rows.ts`) for `cloneOfKey` and for the removal log, which now live in `clone-of-key.ts` and `worktree-removal-log.ts`.
 * - the outcome file and ticket references (1,113 tests) reached the queue's entry module for one four-line function, `declaredRemains`, which now lives in `declared-remains.ts`.
 * - the command table (`src/commands.ts`, about 990 tests) held two plugins' programs as relative path literals, which the graph reads as imports (HEY-237): it names them with `pluginProgram` now
 *   and reaches no file.
 * - the plugins' deps (`code-host-slot.ts`, `fakes/dependencies.ts`) loaded the messaging files and the publish protocol to hand helpers that no code host and no test uses (HEY-237): row mode's code host and the fake
 *   hand helpers that refuse by name, and `realPluginDependencies` hands the real ones.
 * - the registry (`built-in.ts`) loaded all six contracts for their versions and the whole fake tracker for its writer's tools: they are in `contracts/versions.ts` and `fakes/tickets/tracker-writing.ts`.
 * - the reviewer gate's removal log loaded the `worktree:whose` command, and with it the scope check, to read a stamp: that is `worktree-owner-file.ts`.
 *
 * The graph is the one `check:changed` selects by, so an edge here is an edge there: an import, a re-export, a literal `import()`, or a relative path in a string. Each failure names the chain
 * of imports that brought a funnel back. THIS IS A TREE READER (`git ls-files`), so `check:changed` runs it on every source change.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { loadSources, readImportsOf } from "../../../scripts/rstest/import-graph.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { chainToRowMode } from "../../lib/source-reading/import-cycles.ts";
import type { Forward, IsFunnel } from "./selection-funnels.types.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const GRAPH_FILE = /^(src|plugins|scripts)\/.*\.(ts|tsx|mjs|js)$/;
/** A test, a test's support, a fixture or a fake: not part of the runtime graph a gate runs in. */
const NOT_RUNTIME = /\.test\.|(?:^|\/)(?:fixtures|fakes)\/|-fixture\.ts$|(?:^|\/)fake-[^/]*$/;

const GATE_DIRECTORY = "src/ticket-mode/reviewer-gate/";
/** The port and the parts of it. */
const GATE_PORTS: ReadonlySet<string> = new Set(["src/ticket-mode/reviewer-port/reviewer-port.ts", "src/ticket-mode/reviewer-port/gate-modules.ts", "src/ticket-mode/reviewer-port/reviewer-port/clone-repositories.ts", "src/ticket-mode/reviewer-port/started-words.ts"]);
/** The re-point of a reviewer's tree before a direct prompt, which calls the gate's own steps. */
const REPOINT_DIRECTORY = "src/prompt-session/reviewer-repoint/";
/** Row mode's `rows` contract, and the directory of its claim readings. */
const ROWS_FILES = ["src/claim-stall/", "src/plugins/rows.ts"] as const;

/** The queue's entry module and its run log: what the outcome file and ticket references must not load. */
const QUEUE_FILES: ReadonlySet<string> = new Set(["src/ticket-mode/queue/queue-entries-and-outcomes.ts", "src/ticket-mode/queue/run-log.ts"]);
/** The entry module's parts, which are the queue as much as it is. */
const QUEUE_PARTS = "src/ticket-mode/queue/queue-entries-and-outcomes/";

/** One edge that must be there, as `[imported, importer]`: with none, a graph that read nothing would pass every case. */
const CONTROL_EDGES = [["src/worktree/worktree-removal-log.ts", "src/ticket-mode/reviewer-gate/review-tree/review-checkout.ts"], ["src/plugins/rows.ts", "src/worktree/worktree-removal.ts"],
  ["src/ticket-mode/ticket-source/declared-remains.ts", "src/ticket-mode/ticket-source/outcome/pull-requests.ts"], ["src/ticket-mode/ticket-source/declared-remains.ts", "src/ticket-mode/queue/queue-entries-and-outcomes.ts"],
  ["src/commands.ts", "src/bin/bin-program.ts"], ["src/plugins/contracts/versions.ts", "src/plugins/built-in.ts"], ["src/plugins/fakes/tickets/tracker-writing.ts", "src/plugins/built-in.ts"],
  ["src/plugins/fakes/tickets/tracker-writing.ts", "src/plugins/fakes/tracker.ts"], ["src/worktree/worktree-owner-file.ts", "src/worktree/worktree-removal-log.ts"], ["src/worktree/worktree-owner-file.ts", "src/worktree/worktree-owner-program.ts"],
  ["src/messaging/providers/plugin-helpers.ts", "src/plugins/active.ts"], ["src/plugins/handed-to-plugins/publishing-helpers.ts", "src/plugins/active.ts"]] as const;

const forward: Forward = readForward();

function readForward(): Forward {
  const listed = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, env: sandboxGitEnvironment(), encoding: "utf8", maxBuffer: 1 << 26 });
  const sources = loadSources(ROOT, listed.split("\n").filter((path) => GRAPH_FILE.test(path)));
  return new Map(sources.map((source) => [source.path, readImportsOf(ROOT, source)]));
}

/** The chains, one line each, by which each of `entries` reaches a file `isFunnel` names at any depth in `graph`. */
function chainsFrom(graph: Forward, entries: readonly string[], isFunnel: IsFunnel): string[] {
  return entries.flatMap((entry) => chainToRowMode(graph, entry, isFunnel)?.join(" -> ") ?? []);
}

const under = (...prefixes: readonly string[]) => (path: string): boolean => prefixes.some((prefix) => path.startsWith(prefix));
const runtimeFilesUnder = (prefix: string): string[] => forward.keys().filter((path) => path.startsWith(prefix) && !NOT_RUNTIME.test(path)).toArray();
const isGate = (path: string): boolean => GATE_PORTS.has(path) || path.startsWith(REPOINT_DIRECTORY) || path.startsWith(GATE_DIRECTORY);
const isHelperSource = (path: string): boolean => path === "src/ticket-mode/brief-text/publish-protocol.ts" || path === "src/ticket-mode/ticket-source/outcome.ts" || path.startsWith("src/ticket-mode/ticket-source/outcome/") || path.startsWith("src/messaging/");
const isContractOrFake = (path: string): boolean => (path.startsWith("src/plugins/contracts/") && path !== "src/plugins/contracts/versions.ts") || path === "src/plugins/fakes/tracker.ts";

test("the graph holds the edges these guards rest on", () => {
  for (const [imported, importer] of CONTROL_EDGES) assert.ok(forward.get(importer)?.includes(imported), `the graph does not hold ${importer}'s import of ${imported}`);
});

test("a chain that leads to a funnel is named import by import, and one that does not is not reported", () => {
  const graph: Forward = new Map([["a.ts", ["b.ts"]], ["b.ts", ["gate/x.ts"]], ["gate/x.ts", []], ["c.ts", ["d.ts"]], ["d.ts", []]]);
  assert.deepEqual(chainsFrom(graph, ["a.ts", "c.ts"], under("gate/")), ["a.ts -> b.ts -> gate/x.ts"]);
});

test("the plugins' deps and their fake reach no module of the reviewer gate", () => {
  const chains = chainsFrom(forward, ["src/plugins/active.ts", "src/plugins/fakes/dependencies.ts"], isGate);
  assert.deepEqual(chains, [], `these chains bring the reviewer gate into every plugin's test:\n${chains.join("\n")}`);
});

test("the reviewer gate reaches no module of row mode's `rows` or claim readings", () => {
  const repoint = runtimeFilesUnder(REPOINT_DIRECTORY);
  assert.ok(repoint.length > 1, "the re-point's files are in the graph");
  const entries = [...runtimeFilesUnder(GATE_DIRECTORY), ...repoint];
  assert.ok(entries.length > 1 && entries.every((entry) => forward.has(entry)), "the gate's files are in the graph");
  const chains = chainsFrom(forward, entries, under(...ROWS_FILES));
  assert.deepEqual(chains, [], `these chains bring row mode into the reviewer gate:\n${chains.join("\n")}`);
});

test("the outcome file and ticket references reach neither the queue's entry module nor its run log", () => {
  const parts = [...runtimeFilesUnder("src/ticket-mode/ticket-source/outcome/"), ...runtimeFilesUnder("src/ticket-mode/ticket-source/ticket-references/")];
  assert.ok(parts.length > 1, "the parts of the two files are in the graph");
  assert.ok(runtimeFilesUnder(QUEUE_PARTS).length > 1, "the parts of the queue's entry module are in the graph");
  const chains = chainsFrom(forward, ["src/ticket-mode/ticket-source/outcome.ts", "src/ticket-mode/ticket-source/ticket-references.ts", ...parts], (path) => QUEUE_FILES.has(path) || path.startsWith(QUEUE_PARTS));
  assert.deepEqual(chains, [], `these chains bring the queue into every test of the outcome file:\n${chains.join("\n")}`);
});

test("the command table reaches no file: its plugin programs are named by `pluginProgram`, not by a path literal", () => {
  assert.deepEqual(forward.get("src/commands.ts"), [], "the command table's imports (a relative path literal in it reads as one)");
});

test("the code host slot and the plugin fake reach neither the publish protocol, the outcome file nor the messaging files", () => {
  const chains = chainsFrom(forward, ["src/plugins/activation/code-host-slot.ts", "src/plugins/fakes/dependencies.ts"], isHelperSource);
  assert.deepEqual(chains, [], `these chains bring the helpers' modules into every plugin's test:\n${chains.join("\n")}`);
});

test("a module of the outcome file's folder counts as the outcome file", () => {
  assert.ok(isHelperSource("src/ticket-mode/ticket-source/outcome/verdicts.ts"));
});

test("the registry reaches no contract file but the versions, and not the fake tracker", () => {
  const chains = chainsFrom(forward, ["src/plugins/built-in.ts"], isContractOrFake);
  assert.deepEqual(chains, [], `these chains bring the contracts or the fake tracker into every registry test:\n${chains.join("\n")}`);
});

test("the removal log reaches neither the `worktree:whose` command nor the scope check", () => {
  const chains = chainsFrom(forward, ["src/worktree/worktree-removal-log.ts"], (path) => path === "src/worktree/worktree-owner-program.ts" || path === "src/worktree/worktree-scopes.ts");
  assert.deepEqual(chains, [], `these chains bring the worktree commands into the reviewer gate:\n${chains.join("\n")}`);
});
