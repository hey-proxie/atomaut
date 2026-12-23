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
import { EVENT_CASES, NOT_ERRORS, STILL_ERRORS } from "./line-cases.test.support.ts";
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

test("vector test: a line with a secret of each pattern reaches no output, and ordinary lines and units' events do", { skip }, () => {
  const directory = tmpDir("vector-test-");
  const secretLines = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => [name, lineWith(name, secret)]), ...MORE_SECRET_LINES.map((line, index) => [`another shape ${index}`, line])];
  const dropped = secretLines.map(([name, message]) => ({ name, inputs: logInput({ message }), no_outputs_from: ["drop_secrets", "shape"] }));
  const kept = ORDINARY_LINES.map((line, index) => outputOf(`ordinary ${index}`, { message: line, _SYSTEMD_USER_UNIT: "a.service" }, `.message == ${JSON.stringify(line)} && .unit == "a.service"`));
  const events = EVENT_CASES.map(({ name, fields, event, level, unit }) =>
    outputOf(name, fields, `.event == "${event}" && .level == "${level}" && .unit == "${unit}" && !exists(._CMDLINE)`));
  const config = join(directory, "vector.yaml");
  writeFileSync(config, `${vectorConfig(directory, secretPatterns())}\n${stringify({ tests: [...dropped, ...kept, ...events, ...NOT_ERRORS.map(levelOf("info")), ...STILL_ERRORS.map(levelOf("error"))] })}`);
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
