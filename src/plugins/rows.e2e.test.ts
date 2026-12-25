// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host is loaded from this checkout and every operation is handed a stub `run`; the children print what they read and nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { SRC } from "./rows.test.support.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { ChildRunOutcome } from "./rows.e2e.types.ts";

const PROJECT = join(SRC, "packaging", "fixtures", "row-claim-file-overlap-rule", "project");

const PROJECT_FILES = ["project/project-config.ts", "board/board-snapshot-scope.ts", "project/project-vocabulary.ts", "holds/wait-condition.ts"];

/**
 * A module run as an ES module in a child with `ATOMAUT_HOST` set to `host`, after a preload that records the project's files it resolves.
 * @param code the module's source, run with `-e`
 * @param root the scratch folder the child runs in
 * @param host the host file's path, given to the child as `ATOMAUT_HOST`
 */
function runChild(code: string, root: string, host: string): Promise<ChildRunOutcome> {
  const loads = join(root, "loads.txt");
  const preload = join(root, "record-loads.mjs");
  writeFileSync(preload, String.raw`import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
const PROJECT = ${JSON.stringify(PROJECT_FILES.map((file) => `/src/${file}`))};
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  if (PROJECT.some((suffix) => resolved.url.endsWith(suffix))) appendFileSync(${JSON.stringify(loads)}, resolved.url.split("/src/")[1] + "\n");
  return resolved;
} });
`);
  const commandArguments = ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code];
  return new Promise((done) => {
    const child = spawn(process.execPath, commandArguments, { env: { ...process.env, ATOMAUT_HOST: host }, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("exit", (exitCode) => done({ code: exitCode, stdout, stderr, loads: existsSync(loads) ? [...new Set(readFileSync(loads, "utf8").split("\n").filter(Boolean))].toSorted(compareCodeUnits) : [] }));
  });
}

const importOf = (file: string): string => JSON.stringify(pathToFileURL(join(SRC, "ticket-port", file)).href);

test("a program that reads rows by label loads none of the project's declaration, so it runs on a host with no project", async () => {
  const root = temporaryDirectory("rows-no-project-");
  const host = join(root, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { demo: join(root, "demo") }, tickets: {} }));
  const page = JSON.stringify({ data: { repository: { issues: { nodes: [{ number: 7 }], pageInfo: { hasNextPage: false } } } } });
  const outcome = await runChild(`const { readRowsByLabel } = await import(${importOf("rows-by-label.ts")});
    process.stdout.write(JSON.stringify(readRowsByLabel({ label: "in-progress", state: "OPEN", select: "number", run: () => ${JSON.stringify(page)} })));`, root, host);
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.equal(outcome.stdout, '[{"number":7}]', "the row came back through the plugin's reader, which the host file's code host (the default) loaded");
  assert.deepEqual(outcome.loads, [], "no file that evaluates the project's declaration was loaded");
});

test("a delegate whose operation reads the project is given its vocabulary: the adapter reads a `ready` row as ready", async () => {
  const root = temporaryDirectory("rows-project-");
  const checkout = join(root, "project");
  cpSync(PROJECT, checkout, { recursive: true });
  const host = join(root, "host.json");
  writeFileSync(host, JSON.stringify({ schema: 1, home: root, binDir: join(root, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout }], gh: { workers: join(root, "w"), leads: join(root, "l"), leadsHeader: [], leadsWorkspaces: [] } }));
  const issue = { number: 5, title: "A row", body: "", state: "OPEN", createdAt: "2026-10-09T10:00:00Z", author: { login: "a" }, labels: { nodes: [{ name: "ready" }] }, projectItems: { nodes: [] },
    parent: null, subIssues: { nodes: [] }, blockedBy: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] }, timelineItems: { nodes: [] } };
  const outcome = await runChild(`const { githubTicketAdapter } = await import(${importOf("github-adapter.ts")});
    const adapter = githubTicketAdapter({ scope: "a/b", run: () => ${JSON.stringify(JSON.stringify({ data: { repository: { issue } } }))} });
    process.stdout.write(String(adapter.readItem({ tracker: "github", scope: "a/b", id: 5 })?.state));`, root, host);
  assert.equal(outcome.code, 0, outcome.stderr);
  assert.equal(outcome.stdout, "ready");
  assert.ok(outcome.loads.includes("project/project-config.ts") && outcome.loads.includes("project/project-vocabulary.ts"), "and it is the project's own vocabulary it read");
});
