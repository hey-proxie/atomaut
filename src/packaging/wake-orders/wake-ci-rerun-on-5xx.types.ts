/** One check run on a head: its name, its conclusion, and the link to its job. */
export type Check = { name: string; conclusion: string; details_url: string };
/** The answers a fake `gh` gives: the head's check runs, and the call GitHub refuses. */
export type FakeGhAnswers = { checks?: Check[]; refuse?: string };
