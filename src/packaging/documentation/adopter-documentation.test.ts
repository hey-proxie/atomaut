// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `row-file` and `dora.ts` reach `gh` only through the stubs this file injects; nothing here runs a real one
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { productRegionsOf } from "../../work-gate/causes/rows-offer.ts";
import { adopterRowKind, milestoneClockFact } from "../../work-gate/org-health.ts";
import { primaryMilestoneRefusal } from "../../row-file/roadmap-and-milestone-checks.ts";
import { parseProjectDeclaration, ProjectDeclarationRefusal } from "../../project/project-config.ts";
import { measureRepository } from "../../readings/dora.ts";
import { isShipped } from "../../trunk/release-behind-main.ts";
import type { ReleaseCase, ReleaseCounter, Untyped } from "./adopter-documentation.types.ts";

const PRIMARY = "v3 — Ready for a first outside adopter";
const CODE = [
  { key: "a11ign", repo: "a11ign/a11ign" }, { key: "agent-org", repo: "a11ign/agent-org" }, { key: "lab", repo: "a11ign/lab" }, { key: "toolchain", repo: "a11ign/toolchain" },
];
const TRACKERS = [{ key: "", repo: "a11ign/a11ign", board: { owner: "a11ign", number: 2 } }];
/**
 * The documents `adopterDocs` names in these cases. They lie under no releasablePaths entry, and that stays so: releasablePaths also decides which pull request owes a version, so widening it would make every README edit owe a changeset.
 */
const DOCS = ["README.md", "RELEASE.md", "docs/try-it.md"];

/**
 * The declaration as it stands: `a11ign/a11ign` releases `packages/cli/`, and the tooling repositories declare `adopterFacing: false`, which is what makes the milestone rule active.
 * `adopterDocs` goes on the named repository, or on none. It builds declarations by hand, past the parser, so it can name a tooling repository that the parser refuses.
 * @param adopterDocumentation the list to declare, or none to declare no list
 * @param on the repository whose entry gets the list
 */
const declared = (adopterDocumentation?: string[], on = "a11ign/a11ign"): Untyped => ({
  tracker: TRACKERS, code: CODE,
  dora: [
    { repo: "a11ign/a11ign", releasablePaths: ["packages/cli/"] },
    { repo: "a11ign/agent-org", releasablePaths: ["src/"] },
    { repo: "a11ign/lab", releasablePaths: ["src/"], adopterFacing: false },
    { repo: "a11ign/toolchain", releasablePaths: ["src/"], adopterFacing: false },
  ].map((entry) => (adopterDocumentation !== undefined && entry.repo === on ? { ...entry, adopterDocs: adopterDocumentation } : entry)),
});
const PROJECT = { schema: 1, tracker: TRACKERS, code: [{ key: "", repo: "a11ign/a11ign" }, { key: "lab", repo: "a11ign/lab" }] };
/**
 * A project.json text with ONE `dora` entry, for the parser.
 * @param entry the fields laid over that one entry
 */
const withDora = (entry: object) => JSON.stringify({ ...PROJECT, dora: [{ repo: "a11ign/a11ign", release: { kind: "tag" }, releasablePaths: ["packages/cli/"], ...entry }] });

const WITHOUT = declared();
const WITH = declared(DOCS);

test("a docs-only Region is `org` with no adopterDocs (CONTROL) and `adopter` with the file named on the a11ign/a11ign entry", () => {
  for (const file of DOCS) assertAdopterOnlyWithTheKey(file);
  assert.equal(adopterRowKind(["a11ign:README.md"], declared(["README.md"])).kind, "adopter", "the one-file declaration the row names");
  assert.equal(adopterRowKind(["a11ign:docs/try-it.md"], declared(["README.md"])).kind, "org", "a file the list does not name stays org");
  assert.equal(adopterRowKind(["a11ign:docs/try-it.md"], declared(["docs/"])).kind, "adopter", "a directory prefix covers what is under it, by `regionCovers`");
  assert.equal(adopterRowKind(["a11ign:docsite/x.md"], declared(["docs/"])).kind, "org", "and not what merely shares its spelling");
});

function assertAdopterOnlyWithTheKey(file: string): void {
  const before = adopterRowKind([`a11ign:${file}`], WITHOUT);
  assert.equal(before.kind, "org", `CONTROL: ${file} is org without the key`);
  assert.match(String(before.because), new RegExp(`\`a11ign:${file.replaceAll(".", String.raw`\.`)}\` lies under no releasable path of an adopter-facing repository`), "the reason a filer reads is unchanged");
  assert.deepEqual(adopterRowKind([`a11ign:${file}`], WITH), { kind: "adopter", unreadable: false, because: null }, `${file} is adopter with it`);
}

test("ONE entry under adopterDocs is enough, and the key is the repository's: a docs entry of another repository does not count", () => {
  assert.equal(adopterRowKind(["atomaut:docs/messaging.md", "a11ign:README.md"], WITH).kind, "adopter", "one of two entries");
  assert.equal(adopterRowKind(["toolchain:README.md"], WITH).kind, "org", "README.md under toolchain is not a11ign's README.md");
  assert.equal(adopterRowKind(["a11ign:README.md"], declared(DOCS, "a11ign/toolchain")).kind, "org", "adopterDocs on the toolchain entry says nothing about a11ign's");
  assert.equal(adopterRowKind(["a11ign:README.md"], { ...WITH, code: CODE.filter((code) => code.key !== "a11ign") }).kind, "org", "a repository `code` does not key is left out, never guessed");
  assert.equal(adopterRowKind(null, WITH).unreadable, true, "an unreadable Region stays unreadable");
});

const parseDocumentationOnTooling = () => parseProjectDeclaration(withDora({ repo: "a11ign/lab", adopterFacing: false, adopterDocs: ["README.md"] }), "fixture");

test("the same Region under an adopterFacing: false repository stays org, and declaring adopterDocs on that entry is refused", () => {
  const onTooling = declared(["README.md"], "a11ign/lab");
  assert.deepEqual(adopterRowKind(["lab:README.md"], onTooling).kind, "org", "the list on a tooling repository is not read");
  assert.match(String(adopterRowKind(["lab:README.md"], onTooling).because), /lies under no releasable path of an adopter-facing repository|adopterFacing: false/);
  assert.equal(adopterRowKind(["atomaut:README.md"], declared(["README.md"], "a11ign/agent-org")).kind, "org", "the tool's own entry is no adopter's either");
  assert.throws(parseDocumentationOnTooling, ProjectDeclarationRefusal);
  assert.throws(parseDocumentationOnTooling, /dora\[0\]\.adopterDocs.*adopterFacing: false/);
  assert.doesNotThrow(() => parseProjectDeclaration(withDora({ repo: "a11ign/lab", adopterFacing: true, adopterDocs: ["README.md"] }), "fixture"), "CONTROL: the same list on an adopter-facing entry parses");
});

test("primaryMilestoneRefusal refuses the docs-only Region without the key and returns null with it", () => {
  const body = "## Region\n\n```\na11ign:README.md\na11ign:docs/try-it.md\n```\n";
  const dependencies = { primaryMilestones: () => [PRIMARY], run: () => "" } as Untyped;
  const refused = primaryMilestoneRefusal(["--milestone", PRIMARY], body, { tracker: TRACKERS[0] as Untyped, declaration: WITHOUT, ...dependencies });
  assert.match(String(refused), /REFUSING to file an org row into the primary milestone/);
  assert.match(String(refused), /`a11ign:README\.md` lies under no releasable path of an adopter-facing repository/);
  assert.equal(primaryMilestoneRefusal(["--milestone", PRIMARY], body, { tracker: TRACKERS[0] as Untyped, declaration: WITH, ...dependencies }), null);
  const code = "## Region\n\n```\na11ign:src/notes.md\n```\n";
  assert.notEqual(primaryMilestoneRefusal(["--milestone", PRIMARY], code, { tracker: TRACKERS[0] as Untyped, declaration: WITH, ...dependencies }), null, "a file the list does not name is still refused with the key declared");
});

const MILESTONE = { number: 8, title: PRIMARY, description: "Primary: yes" };
const openRow = (number: number, entries: string[]) => ({
  number, title: `row ${number}`, labels: [{ name: "ready" }], milestone: MILESTONE, createdAt: "2026-10-09T02:00:00Z", updatedAt: "2026-10-09T02:00:00Z",
  body: `## Region\n\n\`\`\`\n${entries.join("\n")}\n\`\`\`\n\n## Acceptance\n\n\`\`\`\nnpx rstest run\n\`\`\`\n`,
});
const NOW = Date.parse("2026-10-09T09:00:00Z");
const counted = (declaration: Untyped, rows: unknown[]) => milestoneClockFact({ openRowsRead: rows, prsRead: [], now: NOW, declaration })?.rows.map((row) => row.number);

test("milestoneClockFact counts the docs-only row with adopterDocs and not without; a code row counts either way", () => {
  const rows = [openRow(4529, ["a11ign:README.md"]), openRow(4530, ["a11ign:packages/cli/src/run.ts"]), openRow(4531, ["toolchain:README.md"])];
  assert.deepEqual(counted(WITHOUT, rows), [4530], "CONTROL: without the key only the code row counts");
  assert.deepEqual(counted(WITH, rows), [4529, 4530], "with it the docs row counts too, and the tooling row still does not");
});

const repository = (adopterDocumentation?: string[]) => ({ repo: "a11ign/a11ign", release: { kind: "tag" }, releasablePaths: ["packages/cli/"], ...(adopterDocumentation === undefined ? {} : { adopterDocs: adopterDocumentation }) }) as Untyped;
const countedFor: ReleaseCounter = (repositoryConfig, paths) => {
  const readers = {
    releases: () => [], regressions: () => [], range: () => ({ status: "ahead", commits: [] }),
    mergedPrs: () => [{ number: 13, mergedAt: "2026-10-09T03:27:00Z", mergeCommit: "a".repeat(40), paths }],
  } as Untyped;
  return JSON.stringify(measureRepository(repositoryConfig, readers, { now: NOW })).includes("\"changes\":1") ? 1 : 0;
};

test("isReleasable and isShipped answer the SAME for README.md with and without adopterDocs: not releasable either way", () => {
  for (const adopterDocumentation of [undefined, DOCS]) assertDocumentationNeverReleasable(adopterDocumentation, { repo: repository(adopterDocumentation), countedFor });
});

function assertDocumentationNeverReleasable(adopterDocumentation: string[] | undefined, { repo, countedFor }: ReleaseCase): void {
  for (const file of DOCS) assertNotReleasable(file, adopterDocumentation, { repo, countedFor });
  assert.equal(isShipped("packages/cli/src/run.ts", repo.releasablePaths), true, "positive control: a releasable path still ships");
  assert.equal(countedFor(repo, ["packages/cli/src/run.ts"]), 1, "positive control: and the DORA reading counts it");
}

function assertNotReleasable(file: string, adopterDocumentation: string[] | undefined, { repo, countedFor }: ReleaseCase): void {
  assert.equal(isShipped(file, repo.releasablePaths), false, `isShipped ${file} (adopterDocs ${adopterDocumentation === undefined ? "absent" : "named"})`);
  assert.equal(countedFor(repo, [file]), 0, `isReleasable ${file} (adopterDocs ${adopterDocumentation === undefined ? "absent" : "named"})`);
}

test("the 60% product share is NOT widened: productRegionsOf is deepEqual with and without adopterDocs, by choice", () => {
  assert.deepEqual(productRegionsOf(WITH), productRegionsOf(WITHOUT));
  assert.deepEqual(productRegionsOf(WITH).find((region) => region.key === "a11ign")?.paths, ["packages/cli/"], "positive control: the declared entry is read, and only by its releasablePaths");
});

test("no module but the milestone rule reads adopterDocs (a marker that notices the one reader, then finds the others empty)", () => {
  const source = join(import.meta.dirname, "..", "..");
  const reads = (file: string) => readFileSync(join(source, file), "utf8").includes("adopterDocs");
  assert.equal(reads("work-gate/org-health/milestone-clock-rows.ts"), true, "positive control: the marker recognises the one reader");
  for (const file of ["readings/dora.ts", "trunk/release-behind-main.ts", "work-gate-program.ts"]) assert.equal(reads(file), false, `${file} never reads adopterDocs`);
});

test("(declaration) adopterDocs is read when named, absent stays absent, and every malformed shape is refused naming dora[0].adopterDocs", () => {
  const parsed = parseProjectDeclaration(withDora({ adopterDocs: DOCS }), "fixture").dora[0];
  assert.deepEqual(parsed.adopterDocs, DOCS);
  const plainEntry = parseProjectDeclaration(withDora({}), "fixture").dora[0];
  const facingEntry = parseProjectDeclaration(withDora({ adopterFacing: true }), "fixture").dora[0];
  assert.equal(Object.hasOwn(plainEntry, "adopterDocs"), false, "absent stays absent: no key is added");
  assert.equal(Object.hasOwn(facingEntry, "adopterDocs"), false);
  for (const bad of ["README.md", [], [""], ["README.md", ""], [1], [null], { 0: "README.md" }, null, true]) {
    assert.throws(() => parseProjectDeclaration(withDora({ adopterDocs: bad }), "fixture"), /dora\[0\]\.adopterDocs.*non-empty list/, `refused: ${JSON.stringify(bad)}`);
  }
  assert.throws(() => parseProjectDeclaration(withDora({ adopterFacing: false, adopterDocs: DOCS }), "fixture"), /dora\[0\]\.adopterDocs.*adopterFacing: false/);
});

test("(end to end) a parsed declaration carrying adopterDocs flows through adopterRowKind: the key is read from the file, not from a hand-built object", () => {
  const text = JSON.stringify({ ...PROJECT, code: [{ key: "a11ign", repo: "a11ign/a11ign" }, { key: "lab", repo: "a11ign/lab" }], dora: [
    { repo: "a11ign/a11ign", release: { kind: "tag" }, releasablePaths: ["packages/cli/"], adopterDocs: ["README.md"] },
    { repo: "a11ign/lab", release: { kind: "tag" }, releasablePaths: ["src/"], adopterFacing: false },
  ] });
  const parsed = parseProjectDeclaration(text, "fixture") as Untyped;
  assert.equal(adopterRowKind(["a11ign:README.md"], parsed).kind, "adopter");
  assert.equal(adopterRowKind(["a11ign:RELEASE.md"], parsed).kind, "org", "positive control: a file the parsed list does not name");
});
