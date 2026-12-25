// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the CLI cases run with a PATH whose `gh` is a recorder that exits 1; the incident's own `gh` is injected as a recording effect
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { after, afterEach, test } from "node:test";
import { forgetActivation } from "../plugins/active.ts";

afterEach(() => forgetActivation());

const TRACE = fileURLToPath(new URL("./trace.ts", import.meta.url));
const SCRATCH = mkdtempSync(join(tmpdir(), "freshness-cli-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT },],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
/** A `gh` that records that it was called and fails: a mode that "calls no GitHub" leaves the record absent. */
const GH_BIN = join(SCRATCH, "fake-bin");
const GH_CALLS = join(SCRATCH, "gh-calls.log");
mkdirSync(GH_BIN);
writeFileSync(join(GH_BIN, "gh"), `#!/bin/sh\necho "$@" >> ${GH_CALLS}\nexit 1\n`, { mode: 0o755 });

const wakeRecord = (timestamp: string, session: string) => JSON.stringify({ type: "user", timestamp, message: { role: "user", content: `\n\n<pasted_content id="1">\nYou are \`${session}\` -- row 9001 has been claimed for you.\n</pasted_content>` } });
const blockRecord = (timestamp: string, id: string) => JSON.stringify({ type: "assistant", timestamp, requestId: `req_${id}`, message: { id, model: "claude-sonnet-5-5", role: "assistant", content: [{ type: "text", text: "x" }],
  usage: { input_tokens: 2, output_tokens: 50, cache_read_input_tokens: 6448, cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 100 } } } });

/** A scratch HOME for the CLI: a wake ledger, one transcript of one turn, and the places a run would write. */
function cliHome() {
  const dir = mkdtempSync(join(SCRATCH, "home-"));
  mkdirSync(join(dir, ".cache", "atomaut"), { recursive: true });
  writeFileSync(join(dir, ".cache", "atomaut", "wake-ledger"), "");
  mkdirSync(join(dir, ".claude", "projects", "-proj"), { recursive: true });
  const transcript = join(dir, ".claude", "projects", "-proj", "worker.jsonl");
  writeFileSync(transcript, `${[wakeRecord("2026-10-04T10:00:00.000Z", "worker-9001"), blockRecord("2026-10-04T10:00:04.000Z", "msg_w")].join("\n")}\n`);
  const storePath = join(dir, "events.ndjson");
  const run = (...flags: string[]) => spawnSync(process.execPath, [TRACE, "--", ...flags, "--store", storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: dir, ATOMAUT_HOST: HOST_FILE },
  });
  return { dir, transcript, storePath, run };
}

test("HEY-249: the unit's own entry runs to its end: it ingests and prints the store's line", () => {
  const fakeHome = cliHome();
  const ran = spawnSync(process.execPath, [fileURLToPath(new URL("./freshness.ts", import.meta.url)), "--store", fakeHome.storePath], {
    encoding: "utf8", cwd: PROJECT, env: { PATH: `${GH_BIN}:/usr/bin:/bin`, HOME: fakeHome.dir, ATOMAUT_HOST: HOST_FILE, ATOMAUT_BUDGET_RUN: "1:test" },
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /^trace store: /m);
});
