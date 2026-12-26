/**
 * A number may appear in the public claim ONLY if a recorded gate output, or a dated measurement record it cites, contains it.
 * Where no gate has printed a figure yet, the claim says the figure is being re-measured, and that sentence is the honest state.
 * The claim never says "no false positives": that phrase is about the web, and what was measured is a corpus.
 * Only the latest gate entry is checked, the one reported() picks as current: older entries are archival and predate this rule.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { UnsourcedFiguresOptions } from "./public-claim.types.ts";
import { REPO, CLAIM_FILES, claimBlockIn, figuresIn, SKIP_FIXTURE, recordedGateOutput, readProjectFile, citedMeasurementRecords } from "./public-claim/claim-fixture.ts";

/**
 * The figures of `block` that no gate output and no record the block cites holds.
 * @param options the project file, the claim text, the gate output and the reader of project files
 * @param options.file the project file the block comes from, whose links resolve from its folder
 * @param options.block the claim text to check
 * @param options.gates the verbatim output of every recorded gate entry
 * @param options.read reads a project file by its path, or returns undefined when it is absent
 */
function unsourcedFigures({ file, block, gates, read = readProjectFile }: UnsourcedFiguresOptions): string[] {
  const records = citedMeasurementRecords(file, block, read).join("\n");
  const isSourced = (n: string) => [gates, records].some((source) => source.includes(n) || source.includes(n.replaceAll(',', "")));
  return figuresIn(block).filter((n) => !isSourced(n));
}

const sentence = (target: string, figure: string) => `took ${figure} s ([cost](${target}))`;

test("every figure in the public claim is sourceable from a recorded gate result", { skip: SKIP_FIXTURE }, () => {
  const gates = recordedGateOutput();
  const unsourced = [...new Set(CLAIM_FILES.flatMap((file) => unsourcedFigures({ file, block: claimBlockIn(file), gates })))];

  const offending = unsourced;

  assert.deepEqual(offending, [],
    "these figures are in the public claim and in no recorded gate output, so nothing keeps them true: "
    + `${offending.join(", ")}. Record the gate's verbatim output in docs/board/reported/, or take `
    + "the figure out of the claim and say it is being re-measured.");
});

test("a cited measurement record sources a figure only when it exists, is headed 'Measured <date>' and holds the figure", () => {
  const files: Record<string, string> = {
    "docs/cost.md": "# Cost\n\nMeasured 2026-09-24 for #2271.\n\none capture took 105 s to 460 s\n",
    "docs/essay.md": "# An essay\n\nabout 105 s to 460 s, trust me\n",
  };
  const read = (relative: string) => files[relative];
  assert.deepEqual(unsourcedFigures({ file: "README.md", block: sentence("./docs/cost.md", "105"), gates: "", read }), []);
  assert.deepEqual(unsourcedFigures({ file: "docs/try-it.md", block: sentence("./cost.md", "460"), gates: "", read }), []);
  assert.deepEqual(unsourcedFigures({ file: "README.md", block: sentence("./docs/cost.md", "999"), gates: "", read }), ["999"]);
  assert.deepEqual(unsourcedFigures({ file: "README.md", block: sentence("./docs/essay.md", "105"), gates: "", read }), ["105"]);
  assert.deepEqual(unsourcedFigures({ file: "README.md", block: sentence("./docs/gone.md", "105"), gates: "", read }), ["105"]);
});

test("the live claim cites a measurement record where the project says it did (the control that the source above is read)", { skip: SKIP_FIXTURE }, () => {
  const block = claimBlockIn("docs/try-it.md");
  assert.ok(citedMeasurementRecords("docs/try-it.md", block, readProjectFile).length > 0,
    "docs/try-it.md's claim block no longer cites a 'Measured <date>' record, so this control has nothing to read");
});

test("every file carrying a CLAIM block is IN the list, so one cannot be added unguarded", { skip: SKIP_FIXTURE }, () => {
  const roots = ["README.md", ...walkDocuments()];
  const carrying = roots.filter((file) =>
    readFileSync(path.join(REPO, file), "utf8").includes("<!-- CLAIM:BEGIN"));
  assert.ok(carrying.length >= 3,
    `only ${carrying.length} file(s) carry a CLAIM block; the scan is broken, not the claims withdrawn`);

  const unlisted = carrying.filter((file) => !(CLAIM_FILES as readonly string[]).includes(file));
  assert.deepEqual(unlisted, [],
    "these files carry a CLAIM:BEGIN block and are not in CLAIM_FILES, so nothing checks their figures:\n"
    + unlisted.map((f) => `  ${f}`).join("\n")
    + "\n\nA claim block that nothing reads is worse than none: it looks guarded.");
});

/**
 * Every markdown file under `docs/`, which with the README is the surface a stranger is sent to.
 * @param directory the folder to walk, relative to the repository root
 */
function walkDocuments(directory = "docs"): string[] {
  return readdirSync(path.join(REPO, directory), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules") return [];
    const relative = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return walkDocuments(relative);
    return entry.name.endsWith(".md") ? relative : [];
  });
}
