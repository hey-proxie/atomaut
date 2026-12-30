import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { REPO } from "./no-a11ign-defaults.test.support.ts";

/** The row path's answers about the tool's repository, as a process serving the project `declaration` declares gives them. The process serves a copy of the fixture project, whose roles, vocabulary and units the row path also reads as it loads. */
function rowPathOf(declaration: Record<string, unknown>): Record<string, unknown> {
  const directory = temporaryDirectory("no-a11ign-project-");
  cpSync(fileURLToPath(new URL("../../packaging/fixtures/project-tree/", import.meta.url)), directory, { recursive: true });
  const fixture = JSON.parse(readFileSync(join(directory, ".agent-org", "project.json"), "utf8")) as Record<string, unknown>;
  writeFileSync(join(directory, ".agent-org", "project.json"), JSON.stringify({ ...fixture, ...declaration }));
  const host = join(directory, ".agent-org", "host.json");
  writeFileSync(host, readFileSync(host, "utf8").replaceAll("@@PROJECT@@", () => directory));
  const module = (path: string): string => JSON.stringify(new URL(path, import.meta.url).href);
  const script = `
    const { homeProjectDeclaration, toolRepositoryIn } = await import(${module("../../project/project-config.ts")});
    const { rowTracker } = await import(${module("../../row-file/row-tracker.ts")});
    const { productRegionsOf } = await import(${module("../../work-gate/causes/rows-offer.ts")});
    const declaration = homeProjectDeclaration();
    console.log(JSON.stringify({
      declared: [toolRepositoryIn(declaration.tracker), toolRepositoryIn(declaration.code)],
      orgRowTracker: rowTracker(["atomaut:src/x.ts"], declaration, declaration.tracker).tracker.key,
      productPaths: productRegionsOf(declaration),
    }));
  `;
  const environment = { ...process.env, ATOMAUT_HOST: host, ATOMAUT_TICKET: "" };
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env: environment, cwd: directory })) as Record<string, unknown>;
}

const BOARD = { owner: "acme", number: 1 };
const releasable = (repository: string) => ({ repo: repository, release: { kind: "tag" }, releasablePaths: ["src/"] });

test("HEY-8: a project that declares no atomaut entry gives the row path no tool repository, and nothing of a11ign's stands in for it", () => {
  const answers = rowPathOf({ tracker: [{ key: "", repo: REPO, board: BOARD }], code: [{ key: "", repo: REPO }], dora: [releasable(REPO)] });
  assert.deepEqual(answers, { declared: [null, null], orgRowTracker: "", productPaths: [{ key: "", paths: ["src/"] }] });
});

test("HEY-8: a project that declares its own atomaut entries gives the row path those, never a11ign's (the positive control)", () => {
  const tool = "acme/agent-org";
  const answers = rowPathOf({
    tracker: [{ key: "", repo: REPO, board: BOARD }, { key: "agent-org", repo: tool, board: { owner: "acme", number: 2 } }],
    code: [{ key: "", repo: REPO }, { key: "agent-org", repo: tool }], dora: [releasable(REPO), releasable(tool)],
  });
  assert.deepEqual(answers, { declared: [tool, tool], orgRowTracker: "agent-org", productPaths: [{ key: "", paths: ["src/"] }] });
});
