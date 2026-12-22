// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only the Vector binary the caller names, on files of its own, with a stand-in journalctl
/**
 * Vector's own `vector test` and `vector validate` over the rendered configuration. Run with ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN=<a Vector 0.64.0 binary>: CI has no Vector.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { secretPatterns } from "./journal.ts";
import { vectorConfig } from "./render.ts";
import { lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, ORDINARY_LINES } from "./secrets.test.support.ts";

const binary = process.env.ATOMAUT_VECTOR_BIN;
const skip = process.env.ATOMAUT_HOST_TESTS === "1" && binary !== undefined ? false : "set ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN";

const logInput = (fields: Record<string, string>) => [{ insert_at: "drop_secrets", type: "log", log_fields: fields }];

const levelOf = (level: "info" | "error") => ([unit, line]: readonly [string, string]) =>
  outputOf(`${level}: ${unit} ${line}`, { message: line, _SYSTEMD_USER_UNIT: unit }, `.level == "${level}"`);

function outputOf(name: string, fields: Record<string, string>, assertion: string) {
  return { name, inputs: logInput(fields), outputs: [{ extract_from: "shape", conditions: [{ type: "vrl", source: assertion }] }] };
}

const PAGES = "announcement-emulator-frozen-pages.service";
const PAGE_TEST = "announcement-emulator-frozen-pages-test-2595073.service";
const TMP_PRUNE = "a11ign-tmp-prune.service";
const access = (rest: string) => `192.168.1.2 - - [22/Dec/2026 21:21:26] ${rest}`;
const denied = (profile: string) => `audit: type=1400 audit(1.2:3): apparmor="DENIED" operation="open" profile="${profile}" name="/etc/passwd" comm="${profile}"`;

/** Lines that say "error" or "denied" and are no failure, as `[unit, line]`. */
const NOT_ERRORS: readonly [string, string][] = [
  [PAGES, access('"POST /api/log-route-error HTTP/1.1" 404 -')],
  [PAGES, access('"GET /assets/RouteErrorBoundary-CnOcsHkI.js HTTP/1.1" 200 -')],
  [PAGES, access("code 404, message File not found")],
  ["kernel", denied("who")],
  [PAGE_TEST, `${PAGE_TEST}: Failed with result 'exit-code'.`],
  [PAGE_TEST, "ConnectionResetError: connection reset by peer"],
  [TMP_PRUNE, "refused 12 path(s), each with its reason -- nothing here was removed:"],
  [TMP_PRUNE, "  /tmp/x  [aged] -- its owner could not be read"],
  ["atomaut-worktree-prune.service", "refused 1 HELD worktree(s) -- each line says what holds it; nothing removed:"],
];

/** Their nearest neighbours that are failures. */
const STILL_ERRORS: readonly [string, string][] = [
  [PAGES, access('"GET /x HTTP/1.1" 500 -')],
  [PAGES, access("code 501, message Unsupported method")],
  [PAGES, "ConnectionResetError: [Errno 104] Connection reset by peer"],
  ["kernel", denied("snap.thing")],
  [TMP_PRUNE, "2 path(s) could NOT be removed and are still there:"],
  [TMP_PRUNE, "  [cause]: Error: ENOENT: no such file or directory"],
  ["a.service", "request refused 3 times"],
  ["a.service", "  at connect: connection refused"],
];

test("vector test: a line with a secret of each pattern reaches no output, and ordinary lines and units' events do", { skip }, () => {
  const directory = tmpDir("vector-test-");
  const secretLines = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => [name, lineWith(name, secret)]), ...MORE_SECRET_LINES.map((line, index) => [`another shape ${index}`, line])];
  const dropped = secretLines.map(([name, message]) => ({ name, inputs: logInput({ message }), no_outputs_from: ["drop_secrets", "shape"] }));
  const kept = ORDINARY_LINES.map((line, index) => outputOf(`ordinary ${index}`, { message: line, _SYSTEMD_USER_UNIT: "a.service" }, `.message == ${JSON.stringify(line)} && .unit == "a.service"`));
  const testFailure = outputOf("a test unit's failure", { message: "x", MESSAGE_ID: "d9b373ed55a64feb8242e02dbe79a49c", USER_UNIT: PAGE_TEST }, '.event == "log" && .level == "info"');
  const failed = outputOf("a unit's failure", { message: "x", MESSAGE_ID: "d9b373ed55a64feb8242e02dbe79a49c", USER_UNIT: "b.service", _SYSTEMD_UNIT: "user@1000.service", _CMDLINE: "secret" },
    '.event == "failed" && .level == "error" && .unit == "b.service" && !exists(._CMDLINE)');
  const restarted = outputOf("a restart", { message: "x", MESSAGE_ID: "5eb03494b6584870a536b337290809b3" }, '.event == "restart"');
  const started = outputOf("a success", { message: "x", MESSAGE_ID: "39f53479d3a045ac8e11786248231fbf" }, '.event == "started" && .level == "info"');
  const config = join(directory, "vector.yaml");
  writeFileSync(config, `${vectorConfig(directory, secretPatterns())}\n${stringify({ tests: [...dropped, ...kept, failed, testFailure, restarted, started, ...NOT_ERRORS.map(levelOf("info")), ...STILL_ERRORS.map(levelOf("error"))] })}`);
  const run = spawnSync(binary ?? "", ["test", config], { encoding: "utf8" });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});

test("vector validate: the configuration is accepted where journalctl is of systemd 255", { skip }, () => {
  const directory = tmpDir("vector-validate-");
  const journalctl = join(directory, "journalctl");
  writeFileSync(journalctl, '#!/bin/sh\necho "systemd 255 (255.4)"\n');
  chmodSync(journalctl, 0o755);
  const config = join(directory, "vector.yaml");
  writeFileSync(config, vectorConfig(directory, secretPatterns()));
  const env = { ...process.env, PATH: `${directory}:${process.env.PATH}` };
  const run = spawnSync(binary ?? "", ["validate", "--skip-healthchecks", config], { encoding: "utf8", env });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
});
