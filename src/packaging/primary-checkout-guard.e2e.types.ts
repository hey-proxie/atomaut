/** What one hook run reported: its exit status, and the text it printed to stderr. */
export type Verdict = { status: number; stderr: string };

/** The arguments of one `post-checkout` run: git's three positional arguments, and any environment overrides for the hook. */
export type PostCheckoutArguments = { prevHead: string; newHead: string; isBranchCheckout: "0" | "1"; env?: Record<string, string> };
