/** Test support: a host whose tracker and code host are stand-ins, and `scripts/evals/collect-auto-answers.ts` run on it as a process (HEY-622). One past ask: on HEY-1's pull request, asked on 2099-01-02 and answered by the session. */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ReplayCase } from "../decisions/auto-answer-replay.types.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";

const COLLECTOR = fileURLToPath(new URL("../../../scripts/evals/collect-auto-answers.ts", import.meta.url));

export const PULL = "https://github.com/o/r/pull/1";
export const DECISION = "The parser reads only the first line of a file";
export const VERDICT = `**Review of #1 at \`abc1234\`, by reviewer-1: needs a decision.**\n> "${DECISION}"\nReading 1 (hold the plan): read one line.\nReading 2 (accept the departure): read every line.\nI recommend Reading 2.`;
const ASKED_AT = "2099-01-02T12:00:00Z";

const DESCRIPTION = "Do it.\n\n## Decisions (Ann, 2099-01-02)\n\n* **Decision:** decided on the day it was asked";

/** Answers `gh` as the code host would for one repository `o/r` with one reviewed pull request. It answers a description only for that pull request's address. */
const GH = `#!/usr/bin/env node
const given = process.argv.slice(2);
const say = (value) => process.stdout.write(typeof value === "string" ? value : JSON.stringify(value));
if (given[0] === "repo") say("r");
else if (given.includes("url=${PULL}")) say({ data: { resource: { body: "Rewritten since.", userContentEdits: { nodes: [{ editedAt: "2099-01-03T00:00:00Z", diff: "Rewritten since." }, { editedAt: "2099-01-01T00:00:00Z", diff: "As it read then." }] } } } });
else if (given.includes("owner=o")) say({ data: { repository: { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ url: "${PULL}", headRefName: "hey-1-parser", title: "feat: parser", reviews: { nodes: [{ body: ${JSON.stringify(VERDICT)}, submittedAt: "${ASKED_AT}", author: { login: "a11ign-reviewer" } }] } }] } } } });
else process.exit(1);
`;

const ISSUE = { identifier: "HEY-1", title: "Parser", description: DESCRIPTION, url: "https://linear.app/x/issue/HEY-1", branchName: "hey-1", priority: 2, state: { name: "Backlog", position: 0 }, team: { key: "HEY" }, project: null, parent: null };

/** Loaded into the collector before it starts: every `https` request goes to a server in the same process, which answers each read with HEY-1, as Linear would. */
const LINEAR = `import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";

const server = http.createServer((request, response) => request.resume().on("end", () => response.end(${JSON.stringify(JSON.stringify({ data: { issues: { nodes: [ISSUE] } } }))})));
await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
server.unref();
https.request = (url, options) => http.request({ ...options, host: "127.0.0.1", port: server.address().port, path: url.pathname });
syncBuiltinESMExports();
`;

/** Run the collector on a host of its own; what it wrote as the replay's set. */
export function collectedSet(): readonly ReplayCase[] {
  const root = temporaryDirectory("collect-auto-answers-");
  const stubbed = `--import=${pathToFileURL(join(root, "linear.mjs")).href}`;
  const environment = { ...process.env, [HOST_FILE_ENV]: laidHost(root), PATH: [laidPrograms(root), process.env.PATH].join(delimiter), NODE_OPTIONS: [process.env.NODE_OPTIONS, stubbed].join(" ") };
  execFileSync(process.execPath, [COLLECTOR], { env: environment, encoding: "utf8", stdio: "pipe" });
  return JSON.parse(readFileSync(join(root, "state", "evals", "auto-answer", "answered.json"), "utf8")) as ReplayCase[];
}

/** The stand-ins under `root`; the folder to put first on `PATH`. */
function laidPrograms(root: string): string {
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), GH);
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(join(root, "linear.mjs"), LINEAR);
  return bin;
}

/** A host file under `root`, with its clone, HEY-1's plan and the session's answer; its path. */
function laidHost(root: string): string {
  laidClone(join(root, "demo"));
  laidState(join(root, "state", "tickets"));
  writeFileSync(join(root, "linear.key"), "lin_api_test\n");
  const host = join(root, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { demo: join(root, "demo") }, stateDir: join(root, "state"), tickets: { plan: "-plan-", linearKey: { path: join(root, "linear.key") } } }));
  return host;
}

/** A `clone` of `o/r` whose default branch holds an AGENTS.md. */
function laidClone(clone: string): void {
  mkdirSync(clone);
  writeFileSync(join(clone, "AGENTS.md"), "Read every line.\n");
  fixtureGit(clone, "init");
  fixtureGit(clone, "add", "AGENTS.md");
  fixtureGit(clone, "commit", "-m", "docs");
  fixtureGit(clone, "remote", "add", "origin", "https://github.com/o/r.git");
  fixtureGit(clone, "update-ref", "refs/remotes/origin/HEAD", "HEAD");
}

function laidState(tickets: string): void {
  mkdirSync(join(tickets, "HEY-1", "paths"), { recursive: true });
  writeFileSync(join(tickets, "HEY-1", "paths", "HEY-1-0001-plan-a.md"), `## Key decisions\n\n- ${DECISION}\n`);
  const at = Date.parse(ASKED_AT);
  writeFileSync(join(tickets, "session-answers.json"), JSON.stringify({ answers: [{ key: "HEY-1", ask: `needs a decision on ${PULL}`, at: at + 1000, result: "Accept it.", answeredAt: at + 2000 }] }));
}
