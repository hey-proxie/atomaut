#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: ticket:pull-now -- print a pull request's head and description as JSON: `ticket:pull-now <pull request url>` (A11-290)
/**
 * A call to GitHub belongs in plugins/github/ (ADR 0012), so this program reads the pull request only through the enabled code host. The read passes no review comments, because the stop hook wants only the head and the description, and nothing of this read reaches the card.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { activatePlugins, realPluginDeps } from "../plugins/active.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { hostSettingsOf } from "./worktree-command.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";

/** A pull request's address as GitHub prints it: `https://github.com/<owner>/<repo>/pull/<number>`. */
const PULL_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

/**
 * What `ticket:pull-now` prints for a pull request the code host read. The stop hook (`standoffStop` in `hook.ts`) reads the head and description now, because a stand-off round may end `reviewed` only when it changed something.
 */
export type PullNow = Readonly<{ head: string; body: string }>;

async function printPullNow(url: string): Promise<void> {
  const settings = hostSettingsOf(process.env);
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDeps({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), blocks: ["codeHost"] });
  const read = PULL_URL.test(url) ? await active.codeHost().readPullFeedback(url, "", []) : null;
  const { code, out } = pullNowOf(url, read);
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  process.exit(code);
}

/**
 * The answer for `url`, given the code host's read of it: the pull request's head and description, or why it has none. PURE.
 * @param url the pull request's address, as the user typed it
 * @param feedback the code host's read of that pull request, or null when it read nothing
 */
export function pullNowOf(url: string, feedback: Readonly<{ head: string | null; body?: string }> | null): { code: 0; out: string } | { code: 1 | 2; out: string } {
  if (!PULL_URL.test(url)) return { code: 2, out: "usage: ticket:pull-now https://github.com/<owner>/<repo>/pull/<number>" };
  if (feedback === null || feedback.head === null) return { code: 1, out: `ticket:pull-now: ${url} could not be read` };
  return { code: 0, out: JSON.stringify({ head: feedback.head, body: feedback.body ?? "" } satisfies PullNow) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  const url = process.argv[2] ?? "";
  await printPullNow(url);
}
