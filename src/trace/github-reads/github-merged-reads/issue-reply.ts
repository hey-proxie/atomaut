/**
 * The reply of `gh api` for one issue record.
 */

import { presentFields } from "../../../lib/received.ts";
import { requireShaped } from "../../../lib/shaped.ts";
import type { IssueReply } from "../github-events.types.ts";

export const issueOf = (reply: unknown, path: string): IssueReply => presentFields<IssueReply>(requireShaped<IssueReply>(reply, `the reply of gh api ${path}`));
