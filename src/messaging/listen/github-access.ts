/**
 * THE LISTENER'S GITHUB: what the answers path writes through, and what a walk-through's `Verify:` reads with.
 *
 * **THE GITHUB WRITES ARE THE UNIT'S ACCOUNT, NEVER THE PERSON'S (#1967).** This is the one program here that writes to GitHub, so it refuses to
 * start where no account is declared, as `watch.ts` does for its reads; a ticket-only host is the exception `listenerGithub` explains.
 */

import { TICKET_ONLY_CHECKOUT } from "../../project/project-config.ts";
import type { GithubWriter } from "../answers.types.ts";
import { describeError } from "../ledger/ledger.ts";
import { isAccountDeclared, trackerRepository } from "../ledger/state.ts";
import type { ListenerHost, ProjectSite } from "../listen.types.ts";
import type { Readers } from "../placeholders.types.ts";
import { createGithubWriter } from "../replies/github-writer.ts";
import { hostFiles } from "../watch/watch-list/host-files.ts";
import { createWatchReaders } from "../watch/watch-list/real-readers.ts";

export const NO_ACCOUNT = "no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to write as whoever `gh` last logged in as (#1967)";

/**
 * The GitHub the answers path of the listener on `root` writes through. **A TICKET-ONLY HOST IS THE ONE HOST THAT LISTENS WITH NO ACCOUNT DECLARED in `env`** (`listenWhenConfigured` refuses any other):
 * it has no rows for a request to be asked on, so its listener (the voice microphone loop) writes nothing to GitHub, and its `listener` service declares no `GH_CONFIG_DIR`, as the host's other services do not.
 * There it is {@link refusingGithub}, so a write that ever reached it is refused and never made as whoever `gh` last logged in as (#1967).
 */
export function listenerGithub({ root, env }: ListenerHost): GithubWriter {
  return root === TICKET_ONLY_CHECKOUT && !isAccountDeclared(env) ? refusingGithub() : createGithubWriter();
}

/** A GitHub writer that refuses every call, naming why: no account is declared. */
function refusingGithub(): GithubWriter {
  return { readRow: refuseWrite, comment: refuseWrite, removeLabel: refuseWrite, addLabel: refuseWrite };
}

/** Refuses a GitHub call, naming that no account is declared. */
const refuseWrite = async (): Promise<never> => { throw new Error(NO_ACCOUNT); };

/**
 * The walk-through's `Verify:` reads: the watcher's own, over read-only `gh` and `systemctl`, for the project's tracker. A caller that injected its own `github` is a test's and has none unless it brings them.
 * **A WALK IS AN OPTIONAL CAPABILITY OF A LISTENER THAT ANSWERS REQUESTS, SO IT DOES NOT TAKE THE LISTENER DOWN:** a project with no readable tracker is told on the journal, and a procedure is then refused
 * on its first press (`answers.ts`: no readers, nothing written) while every other request is answered as it was.
 *
 * `{{fleet.*}}` and `{{gate.*}}` read the files `hostFiles` names, so a `Verify:` over a worker power-on can be read (#3646). A ticket-only host ({@link TICKET_ONLY_CHECKOUT}) has no `project.json` and no
 * rows to walk, so it has none and says nothing.
 * @param site the site to read: its `root` is the checkout the walk-through reads
 */
export const verifyingReaders = async (site: Parameters<typeof projectReaders>[0]): Promise<Readers | undefined> => site.root === TICKET_ONLY_CHECKOUT ? undefined : projectReaders(site);

/**
 * The walk-through readers of the project checked out at `root`, or none when its tracker or its host files cannot be read, which is said on `err`.
 * @param site the checkout to read, with `now` for the clock and `err` for the reads that failed
 */
async function projectReaders(site: ProjectSite): Promise<Readers | undefined> {
  const { root, now, err } = site;
  try {
    return createWatchReaders(trackerRepository(root), { now, files: await hostFiles({ root, err: (line) => err(`messaging:listen: ${line}`) }) });
  } catch (error) {
    err(`messaging:listen: walk-throughs are off, so a procedure brief is refused: ${describeError(error)}`);
    return undefined;
  }
}
