/** What Linear said of a key: whose it is, that it was refused, or that Linear could not be asked. */
export type Verdict = Readonly<{ kind: "accepted"; name: string } | { kind: "rejected"; reason: string } | { kind: "unreachable"; reason: string }>;

/** Linear's refusal of a key, with the reason it gave. */
export type RejectedVerdict = Extract<Verdict, { kind: "rejected" }>;

/** What Linear said of a key it did not refuse: whose it is, or that Linear could not be asked. */
export type AnsweredVerdict = Exclude<Verdict, RejectedVerdict>;

/** A key Linear did not refuse, with what it said of it. */
export type GivenKey = Readonly<{ key: string; verdict: AnsweredVerdict }>;

/** An error from a check that carries the HTTP status Linear answered with, if it answered at all. */
export type StatusError = { status?: unknown };

/** How Linear answers the key it is asked about in a test: it is someone's, it is refused, or it cannot be reached. */
export type LinearAnswer = "accepts" | "refuses" | "down" | "unreachable";

/** The options of a test's machine: the Keychain and files it holds, the secrets pasted at the hidden prompt, and how Linear answers. */
export type MachineOptions = { stored?: Map<string, string>; pastes?: string[]; linear?: LinearAnswer };
