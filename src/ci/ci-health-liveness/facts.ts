/** The four reads the verdict needs, each failure recorded and never read as empty. */
import { rows } from "../../plugins/rows.ts";
import type { Attempt, Declared, ReadThunk, Run } from "../ci-health-liveness.types.ts";
import { latestSlot, slotFromWorkflow } from "./cron-slot.ts";

const PAGE_SIZE = 100;

/**
 * `gh`, as this reading runs it: stdin ignored, a buffer for 32 pages of `PAGE_SIZE` KiB, and what it prints on stderr kept to the failure's message. The code host starts the program, when a read first needs it.
 * @param commandArguments the arguments to `gh`
 */
const gh = (commandArguments: string[]): string => rows().runnerWith({ maxBuffer: 32 * PAGE_SIZE * 1024, echo: false })(commandArguments);

/**
 * Everything the verdict needs, read from GitHub. `gh api` spends the CORE pool, so the account that runs this must be named by
 * the caller (`gh-api-budget.md`); this reads no other pool. Each tick makes these calls, never a model turn (`.claude/rules/org-routing-and-timers.md`).
 * A run list with no `workflow_runs` arrives as `undefined`, and the verdict takes it as it came.
 * @param declared the repository, workflow and report issue to read
 * @param declared.repo the repository the workflow lives in
 * @param declared.workflow the workflow file's name
 * @param declared.issue the report issue's number
 * @param now the instant the slot is measured from
 */
export function readFacts({ repo, workflow, issue }: Declared, now: Date) {
  const meta = attempt("the workflow's state", () => rows().workflowDefinitionOf({ repo, workflow, run: gh }));
  const text = attempt("the workflow file (cron)", () => rows().rawFileTextOf({ repo, path: meta.value?.path ?? `.github/workflows/${workflow}`, run: gh }));
  const slot = text.value === null ? null : slotFromWorkflow(text.value);
  const since = slot === null ? null : latestSlot(now, slot).toISOString().replace(".000", "");
  const runs = attempt("the workflow's `schedule` runs", () => rows().scheduledRunsOf({ repo, workflow, perPage: PAGE_SIZE, run: gh }));
  const comments = attempt("the report issue's comments", () => rows().reportCommentBodiesOf({ repo, issue, perPage: PAGE_SIZE, since, run: gh }));
  return {
    slot, runs: runs.value as Run[] | null, comments: comments.value, workflowState: meta.value?.state,
    unread: [meta, text, runs, comments].flatMap((r) => (r.why ? [r.why] : [])),
  };
}

/**
 * One lookup, whose failure is RECORDED and never read as empty: a thrown call or an unparseable answer is `{ value: null, why }`.
 * @template T
 * @param what names the read, for the failure line
 * @param read the lookup to run
 */
function attempt<T>(what: string, read: ReadThunk<T>): Attempt<T> {
  try {
    return { value: read(), why: null };
  } catch (error) {
    const message = Error.isError(error) ? error.message.split("\n", 1)[0] : String(error);
    return { value: null, why: `${what} (${message})` };
  }
}
