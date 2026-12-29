/**
 * The code host `pr:open --hold` reads and drafts a pull request through: the host's runner, its `pullRequestFieldsOf` and its `readyPullRequest`.
 *
 * @module
 */
import { rows } from "../../plugins/rows.ts";
import type { HeldPullView, HoldHost } from "./hold-pull.types.ts";

const VIEW_FIELDS = "url,headRefName,state,body";

/** The real host. */
export const defaultHoldHost: HoldHost = {
  view: (selector, repository) => {
    const run = rows().runnerWith({ echo: false, maxBuffer: 16 * 1024 * 1024 });
    const view = rows().pullRequestFieldsOf({ repo: repository, number: selector, fields: VIEW_FIELDS, run });
    if (view === null) throw new Error(`GitHub did not answer for ${selector} of ${repository}`);
    return view as HeldPullView;
  },
  draft: (repository, number) => rows().readyPullRequest({ number, repo: repository, run: rows().runnerWith({ echo: false }), undo: true }),
};
