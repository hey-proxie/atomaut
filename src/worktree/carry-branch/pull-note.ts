/** The comment on the branch's open pull request naming who carried it and why. */
import { assertNoLeakInArgv } from "../../lib/leak-patterns.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import type { CarryNoteOptions, CarryNoteResult, PullLookup, PullNote } from "../carry-branch.types.ts";
import { errorMessage } from "./error-message.ts";

/** What `execFileSync` let a program print before it cut it off (1 MiB), which the note has always been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The code host's program, run as this tool always ran it: with the git variables of a hook taken off, behind the leak guard so every call is covered, and with what the program says on stderr let through, as `execFileSync` let it.
 */
const codeHostRun = (): RowsRun => rows().runnerWith({ withoutGitEnv: true, maxBuffer: EXEC_FILE_BUFFER, guard: (arguments_) => assertNoLeakInArgv(rows().command, [...arguments_]) });

/**
 * Finds the open PR for `branch` and leaves a comment naming who carried it and why, since the owner learns from the PR itself, not from a message that may go unread.
 * The code host is reached inside each guarded step: a failure is reported as a lookup that failed, never thrown after the push landed, since a throw would exit 1, which means NOT_CARRIED.
 * @param branch the branch whose open PR gets the note
 * @param carrier this session's own name
 * @param options the reason, and the injected dependencies, all optional
 * @param options.reason why the carry happened, the escalation window named
 * @param options.gh the code host's runner; when absent, one is made when first needed
 */
export function noteCarryOnPr(branch: string, carrier: string, options: CarryNoteOptions): CarryNoteResult {
  const { reason, gh } = options;
  const lookup = lookupPullNumber(branch, gh);
  if ("failure" in lookup) return { commented: false, reason: lookup.failure };
  const { prNumber } = lookup;
  if (prNumber === null) {
    return { commented: false, reason: `no open PR found for ${branch} -- nothing to comment on` };
  }
  const failure = postCarryNote({ prNumber, branch, body: `Carried by \`${carrier}\` from a detached checkout: ${reason}`, gh });
  if (failure !== null) return { commented: false, reason: failure };
  return { commented: true, prNumber };
}

function lookupPullNumber(branch: string, gh: RowsRun | undefined): PullLookup {
  try {
    return { prNumber: rows().openPullNumberOfBranch({ repo: REPO, branch, run: gh ?? codeHostRun() }) };
  } catch (error) {
    return { failure: `could not look up the open PR for ${branch} -- ${errorMessage(error)}` };
  }
}

function postCarryNote(note: PullNote): string | null {
  try {
    rows().commentOnPull({ repo: REPO, number: note.prNumber, body: note.body, run: note.gh ?? codeHostRun() });
    return null;
  } catch (error) {
    return `found PR #${note.prNumber} for ${note.branch}, but could not post the note on it -- ${errorMessage(error)}`;
  }
}
