// @ts-check
/**
 * A call to GitHub belongs in plugins/github/ (ADR 0012), so this program reads the pull request only through the enabled code host. The read passes no review comments, because the stop hook wants only the head and the description, and nothing of this read reaches the card.
 */
import { activatePlugins, realPluginDependencies } from "../../plugins/active.ts";
import { gateHelpers } from "../../plugins/handed-to-plugins/reviewing-gate.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { hostSettingsOf } from "../worktree-command.ts";
import type { PullFeedback, PullNow, PullNowAnswer } from "./pull-now-command.types.ts";

/** A pull request's address as GitHub prints it: `https://github.com/<owner>/<repo>/pull/<number>`. */
const PULL_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

export async function printPullNow(url: string): Promise<void> {
  const settings = hostSettingsOf(process.env);
  const active = await activatePlugins(settings.providers, defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones }), blocks: ["codeHost"] });
  const read = PULL_URL.test(url) ? await active.codeHost().readPullFeedback(url, "") : null;
  const { code, out } = pullNowOf(url, read);
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  process.exit(code);
}

/**
 * The answer for `url`, given the code host's read of it: the pull request's head and description, or why it has none. PURE.
 * @param url the pull request's address, as the user typed it
 * @param feedback the code host's read of that pull request, or null when it read nothing
 */
export function pullNowOf(url: string, feedback: PullFeedback | null): PullNowAnswer {
  if (!PULL_URL.test(url)) return { code: 2, out: "usage: ticket:pull-now https://github.com/<owner>/<repo>/pull/<number>" };
  if (feedback === null || feedback.head === null) return { code: 1, out: `ticket:pull-now: ${url} could not be read` };
  return { code: 0, out: JSON.stringify({ head: feedback.head, body: feedback.body ?? "" } satisfies PullNow) };
}
