import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Source } from "../auto-answer.types.ts";

export const ticket = { key: "A11-2", title: "t", description: "Do the thing.", url: "https://linear.app/x/A11-2", branch: "b", status: "s", statusOrder: 0, team: "A11", project: null, priority: 0 } as Entry["ticket"];

/**
 * A running run of {@link ticket}, with `over` in place of its fields.
 * @param over the fields the test sets
 */
export const run = (over: Partial<Entry> = {}): Entry => ({ ticket, repos: [], model: "sonnet", effort: "high", phase: "running", queuedAt: 0, workspace: "w1", ...over }) as Entry;

export const SOURCES: readonly Source[] = [{ label: "the ticket A11-2", url: "https://linear.app/x/A11-2", text: "t" }, { label: "agent-org's AGENTS.md", text: "d" }];
