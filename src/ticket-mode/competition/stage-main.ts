#!/usr/bin/env node
/**
 * Runs one competition by hand: `node src/ticket-mode/competition/stage-main.ts <request.json> [--fake <script> [--fake-review <script>]]`. The board does not
 * start it. With `--fake` each builder is that shell script and each reviewer the one of `--fake-review`, which call no model and spend nothing; without
 * `--fake-review` no reviewer answers, and `--fake-review` alone is refused, since a fake reviewer would judge work that was paid for. Without `--fake` builders and reviewers are Claude Code on the board's account. Either way nothing starts unless `tickets.competitive.enabled` is true. The result is printed as JSON.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { jsonOf } from "../../ticket-eval/fields.ts";
import { fakeBuilder, liveBuilder } from "../../ticket-eval/run/builders.ts";
import { runHost } from "../../ticket-eval/run/host.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { budgeted } from "./budgeted.ts";
import { fakeReviewer, liveReviewer } from "./review/reviewers.ts";
import { runStage } from "./stage.ts";
import { requestOf } from "./stage-request.ts";
import { settingsReader } from "./stage-settings.ts";

const USAGE = "usage: stage-main.ts <request.json> [--fake <shell script> [--fake-review <shell script>]]";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { fake: { type: "string" }, "fake-review": { type: "string" } } });
const { fake, "fake-review": review } = values;
const isReviewerAlone = review !== undefined && fake === undefined;
if (isReviewerAlone || positionals.length !== 1) throw new Error(USAGE);

const POLL_MS = 5000;
const NO_ANSWER = "exit 1";
const [path] = positionals.map((each) => resolve(each));

const host = runHost();
const cancelled = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, () => cancelled.abort());

const log = (line: string) => process.stderr.write(`competition: ${line}\n`);
const asked = jsonOf(readFileSync(path, "utf8"), path);
const result = await runStage(requestOf(asked, path), {
  host,
  settings: settingsReader({ path: hostFilePath(), text: (file) => readFileSync(file, "utf8"), log }),
  builderOf: (model, launch) => (values.fake === undefined ? liveBuilder(host, { model, effort: host.effort }, launch) : fakeBuilder(values.fake, launch)),
  reviewerOf: (model, launch) => (values.fake === undefined ? liveReviewer(host, { model, effort: host.effort }, launch) : fakeReviewer(values["fake-review"] ?? NO_ANSWER, launch)),
  wrap: budgeted(host),
  cancelled: cancelled.signal,
  pollMs: POLL_MS,
  log,
});
process.stdout.write(`${JSON.stringify(result)}\n`);
