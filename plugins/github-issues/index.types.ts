import type { ServiceCall } from "../../src/plugins/manifest/dependencies.types.ts";
import type { TokenSource } from "./settings.types.ts";

/** The seams a call goes through: the token, the `fetch` that sends it, and the board's outside client that times, retries and counts it. */
export type Client = Readonly<{ token: string; request: typeof fetch; outside: ServiceCall }>;

/** What the plugin reads of an issue, as GitHub's REST API answers it. */
export type IssueJson = Readonly<{
  id: number; number: number; title: string; body: string | null; updated_at: string; created_at?: string; html_url: string; repository_url: string;
  state: string; state_reason: string | null; labels: readonly (string | { name: string })[];
  assignee: { id: number; login: string } | null; milestone: { number: number; title: string; description: string | null } | null;
  parent_issue_url: string | null; sub_issues_summary?: { total: number; completed: number }; pull_request?: unknown;
}>;

/** The repository the plugin's issues are in, the prefix of their keys, and the client that reaches it. */
export type Repository = Readonly<{ client: Client; owner: string; repo: string; prefix: string }>;

/** One state of the workflow this plugin keeps: its name, its type as the board reads types (Linear's), and its place in the order. */
export type WorkflowState = Readonly<{ name: string; type: string; position: number }>;

/** The tracker block, read: the repository as `owner/name`, the key prefix, and where the token is. */
export type IssuesSettings = Readonly<{ owner: string; repo: string; prefix: string; token: TokenSource }>;
