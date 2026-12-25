import type { ReviewState } from "../../plugins/contracts/code-host.types.ts";

/** How a test's pull request state differs from one of the org's own that is ready: the state's fields, and its view's check events and draft mark. */
export type PullStateOver = Partial<ReviewState> & Readonly<{ checkEvents?: readonly Record<string, unknown>[]; isDraft?: boolean }>;
