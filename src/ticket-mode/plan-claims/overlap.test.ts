import assert from "node:assert/strict";
import { test } from "node:test";

import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { parsePaths, pathsAsRegion } from "./overlap.ts";

/**
 * The order of two strings by their code units, as the default sort orders them.
 * @param one the first string
 * @param other the second string
 */
const byText = (one: string, other: string): number => (one < other ? -1 : Number(one > other));

test("A11-82: a plan's ## Paths section lists its repository-prefixed paths, bullets only, in order, each once", () => {
  const plan = [
    "# Plan",
    "",
    "## Approach",
    "- `nbl-ui-netbox:src/not/a/path.ts` is in the approach, not the section",
    "",
    "## Paths",
    "- `atomaut:src/ticket-mode/pool/pool.ts`",
    "* `atomaut:src/ticket-mode/`",
    "- `atomaut:src/ticket-mode/pool/pool.ts` again",
    "- `nbl-ui-netbox:docs/guide.md` the guide, with a note after it",
    "  - `atomaut:src/ticket-port/` indented, which is still a bullet",
  ].join("\n");
  assert.deepEqual(parsePaths(plan), ["atomaut:src/ticket-mode/pool/pool.ts", "atomaut:src/ticket-mode/", "nbl-ui-netbox:docs/guide.md", "atomaut:src/ticket-port/"]);
});

test("A11-82: the section ends at the next heading, and a plan without the section declares no paths", () => {
  assert.deepEqual(parsePaths("## Paths\n- `atomaut:a.ts`\n### Notes\n- `atomaut:b.ts`\n"), ["atomaut:a.ts"]);
  assert.deepEqual(parsePaths("# Plan\n- `atomaut:a.ts`\n"), [], "a bullet outside the section is not a path");
  assert.deepEqual(parsePaths(""), []);
});

test("A11-82: a line that is no `repo:path` bullet is nothing: plain text, a bullet without backticks, a bullet with no path, and a bare path", () => {
  assert.deepEqual(parsePaths([
    "## Paths",
    "atomaut:src/a.ts",
    "- src/b.ts",
    "- `src/c.ts`",
    "- `atomaut:`",
    "- `:src/d.ts`",
    "- `atomaut: src/e.ts`",
    "- `atomaut:src/e.ts `",
    "- `atomaut:src/f.ts`",
  ].join("\n")), ["atomaut:src/f.ts"]);
});

test("A11-82: a plan with CRLF line endings reads the same", () => {
  assert.deepEqual(parsePaths("## Paths\r\n- `atomaut:src/a.ts`\r\n- `atomaut:src/b/`\r\n"), ["atomaut:src/a.ts", "atomaut:src/b/"]);
});

const PATHS_ONLY = "# Plan\n\n## Approach\n- `atomaut:src/not/a/path.ts` is in the approach\n\n## Paths\n- `atomaut:src/ticket-mode/pool/pool.ts`\n- `atomaut:src/ticket-mode/`\n- `atomaut:README.md`\n";
const REGION_ONLY = "# Plan\n\n## Region\n\n```\natomaut:src/ticket-mode/pool/pool.ts\nREADME.md\nnbl-ui-netbox:docs/guide.md\n```\n";

test("A11-125: a plan with only a Paths section is read by the overlap wait, and pr:open reads the same paths as its Region", () => {
  const paths = ["atomaut:src/ticket-mode/pool/pool.ts", "atomaut:src/ticket-mode/", "atomaut:README.md"];
  assert.deepEqual(parsePaths(PATHS_ONLY), paths);
  assert.equal(pathsAsRegion(PATHS_ONLY), "## Region\n\n```\natomaut:src/ticket-mode/pool/pool.ts\natomaut:src/ticket-mode/\natomaut:README.md\n```\n\n## Plan paths, end of the Region\n", "the Region ends at a heading, so prose after it is not read as part of it");
  assert.deepEqual([...(declaredRegionFiles(pathsAsRegion(PATHS_ONLY) ?? "", { rootFiles: new Set() }) ?? [])].toSorted(byText), [...paths].toSorted(byText),
    "pr:open's Region reader finds the same files the overlap wait holds on");
});

test("A11-125: a plan with both sections is read from its Paths alone, and a plan with no paths has no Region to derive", () => {
  const both = `${PATHS_ONLY}\n${REGION_ONLY}`;
  assert.deepEqual(parsePaths(both), parsePaths(PATHS_ONLY), "the Region's lines are not added");
  assert.equal(pathsAsRegion(both), pathsAsRegion(PATHS_ONLY));
  assert.equal(pathsAsRegion("## Paths\n\nnothing listed here\n"), null, "a Paths section with no paths is no Region: pr:open reads the ticket's own");
  assert.equal(pathsAsRegion(REGION_ONLY), null, "a plan with no Paths section derives none");
});

test("A11-125: a plan with no Paths section takes the prefixed lines of its fenced Region, and a bare or unfenced one is not read", () => {
  assert.deepEqual(parsePaths(REGION_ONLY), ["atomaut:src/ticket-mode/pool/pool.ts", "nbl-ui-netbox:docs/guide.md"], "a bare README.md names no repository, so it is not read");
  assert.deepEqual(parsePaths("## Region\natomaut:src/a.ts\n"), [], "a Region outside a fence is prose, as before");
});

test("HEY-376: a path with a space inside it is a claim, and the Region pr:open reads holds it in backticks", () => {
  const plan = "## Paths\n- `atomaut:src/a file.ts`\n- `atomaut:src/b.ts`\n";
  assert.deepEqual(parsePaths(plan), ["atomaut:src/a file.ts", "atomaut:src/b.ts"]);
  assert.equal(pathsAsRegion(plan), "## Region\n\n```\n`atomaut:src/a file.ts`\natomaut:src/b.ts\n```\n\n## Plan paths, end of the Region\n");
});

test("HEY-462: a Paths section mixing plain, spaced and accented paths gives a Region that declares every one, and the plain lines as before", () => {
  const paths = ["atomaut:src/b.ts", "atomaut:docs/My File.md", "atomaut:docs/café.md", "atomaut:docs/my notes/", "atomaut:@types/a.d.ts", "atomaut:Read Me.md", "atomaut:README.md"];
  const region = pathsAsRegion(["## Paths", ...paths.map((path) => `- \`${path}\``)].join("\n")) ?? "";
  assert.deepEqual([...(declaredRegionFiles(region, { rootFiles: new Set(["README.md"]) }) ?? [])].toSorted(byText), [...paths].toSorted(byText));
  assert.match(region, /^atomaut:src\/b\.ts$/m);
  assert.match(region, /^atomaut:README\.md$/m);
});

const bulletsOf = (...paths: string[]) => parsePaths(["## Paths", ...paths.map((path) => `- \`atomaut:${path}\``)].join("\n"));

test("HEY-376: a backticked command, a list or a note is not a path with a space, and a folder or an arrow name is one", () => {
  assert.deepEqual(bulletsOf("update --drift", "run -x a.ts", "src/c.ts, src/d.ts", "src/e.ts (new)", "test the thing"), []);
  assert.deepEqual(bulletsOf("docs/my notes/", "src/x -> y.ts"), ["atomaut:docs/my notes/", "atomaut:src/x -> y.ts"]);
});
