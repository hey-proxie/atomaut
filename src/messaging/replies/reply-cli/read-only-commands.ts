/** The `gh` and `systemctl` the command may run: reads only, each asserted on its argv before it starts. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { rows } from "../../../plugins/rows.ts";
import type { ArgvAssertion, CommandRunner } from "../reply-cli.types.ts";

const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 8_000_000;
const execFileAsync = promisify(execFile);

/** What `createGhReaders` is allowed to ask `gh`: a GET of a repository path, or a pull request's review decision. */
const READ_PATH = /^repos\/[\w.-]+\/[\w.-]+\/[\w./?=&,%:-]+$/;

const PR_VIEW_FLAGS = new Set(["--repo", "--json"]);

/**
 * `gh`, as the code host starts it, behind the read-only check: asked when the first call is made, not when the runner is.
 * @param argv the arguments after `gh`
 */
export const guardedGh = (argv: readonly string[]): Promise<string> => rows().asyncRunnerWith({ timeoutMs: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, echo: false, guard: assertReadOnlyGh })(argv);

/**
 * `gh api <path>` and nothing after the path (a GET is the default, and every flag that changes it is a token this refuses), or `gh pr view <n> --repo R --json F`.
 * @param argv the arguments after `gh`
 * @throws {Error} on anything else
 */
export function assertReadOnlyGh(argv: readonly string[]) {
  const isApiRead = argv.length === 2 && argv[0] === "api" && READ_PATH.test(argv[1]);
  const isPrView = argv[0] === "pr" && argv[1] === "view" && /^\d+$/.test(argv[2] ?? "") && argv.slice(3).every((token, at) => (at % 2 === 0 ? PR_VIEW_FLAGS.has(token) : !token.startsWith("-")));
  if (!isApiRead && !isPrView) throw new Error(`chairman:reply reads only: \`gh ${argv.join(" ")}\` is not a read it makes`);
}

export function guardedRunner(file: string, assertRead: ArgvAssertion): CommandRunner {
  return async (argv) => {
    assertRead(argv);
    const { stdout } = await execFileAsync(file, argv, { timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER, encoding: "utf8" });
    return stdout;
  };
}

/**
 * @param argv the arguments that would be given to `systemctl`
 * @throws {Error} unless it is `--user show <unit> -p <properties>`, the one question `createGhReaders` asks systemd
 */
export function assertReadOnlySystemctl(argv: readonly string[]) {
  if (argv[0] !== "--user" || argv[1] !== "show") throw new Error(`chairman:reply reads only: \`systemctl ${argv.join(" ")}\` is not a read it makes`);
}
