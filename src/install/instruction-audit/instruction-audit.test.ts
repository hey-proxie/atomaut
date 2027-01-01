/** HEY-639: the command reports and changes nothing: it writes no file, runs no test, and fails only when it cannot run. */
import assert from "node:assert/strict";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Audit } from "./audit.types.ts";
import { entryFor, fixtureRepository } from "./fixture.test.support.ts";
import { instructionAuditCommand } from "./instruction-audit.ts";

const ENTRIES = [
  entryFor("lint", { kind: "lint", rule: "no-debugger", file: "src/a.js", sample: "debugger;", job: "lint", command: "pnpm run lint" }),
  entryFor("test", { kind: "test", file: "src/a.test.ts", title: "holds", job: "suite" }),
  entryFor("gap", { kind: "none" }),
];

/** Every file under `root` with its content and time of change, the borrowed packages aside. */
const snapshot = (root: string): string[] => readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((path) => !path.startsWith("node_modules") && lstatSync(join(root, path)).isFile())
  .toSorted((a, b) => a.localeCompare(b))
  .map((path) => `${path} ${lstatSync(join(root, path)).mtimeMs} ${readFileSync(join(root, path), "utf8")}`);

test("HEY-639: the audit exits 0 whatever it finds, writes no file and runs no test", async () => {
  const root = fixtureRepository(ENTRIES);
  const before = snapshot(root);
  const { status, stdout } = await inProcess(() => instructionAuditCommand(root, { format: "text" }));
  assert.equal(status, 0);
  assert.match(stdout, /^enforced 2, partially enforced 0, judgment-based 0, unenforced 1, uncertain 0$/mv);
  assert.match(stdout, /^ {4}held by lint rule no-debugger at error for src\/a\.js; runs: CI job lint /mv);
  assert.deepEqual(snapshot(root), before);
});

test("HEY-639: --json gives each rule with its class, found from a folder inside the repository", async () => {
  const root = fixtureRepository(ENTRIES);
  const { stdout } = await inProcess(() => instructionAuditCommand(join(root, "src"), { format: "json" }));
  const audit = JSON.parse(stdout) as Audit;
  assert.equal(audit.root, root);
  assert.deepEqual(audit.verdicts.map(({ id, class: ruleClass }) => [id, ruleClass]), [["lint", "enforced"], ["test", "enforced"], ["gap", "unenforced"]]);
});

test("HEY-639: it exits 2 when there is nothing to audit or the register cannot be read", async () => {
  const empty = temporaryDirectory("instruction-audit-empty-");
  writeFileSync(join(empty, ".git"), "gitdir: elsewhere");
  const nothing = await inProcess(() => instructionAuditCommand(empty, { format: "text" }));
  assert.deepEqual([nothing.status, /no AGENTS\.md, CLAUDE\.md or SKILL\.md/v.test(nothing.stderr)], [2, true]);
  writeFileSync(join(empty, "AGENTS.md"), "- Never push.");
  writeFileSync(join(empty, "instruction-enforcement.json"), JSON.stringify({ entries: [{ id: "half" }] }));
  const broken = await inProcess(() => instructionAuditCommand(empty, { format: "text" }));
  assert.deepEqual([broken.status, /entry 1 needs/v.test(broken.stderr)], [2, true]);
});
