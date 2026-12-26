/** The facts a test gives a pull request's verdict: its author, state, head, labels, body, tip, resolved issues and pull read. */
export type HostFacts = {
  author?: string; state?: string; headSha?: string; headRef?: string; headRepo?: string; baseRepo?: string; labels?: string[]; body?: string;
  tip?: string | "unreadable"; resolved?: number[] | "unreadable"; pull?: "unreadable" | "ok";
};
