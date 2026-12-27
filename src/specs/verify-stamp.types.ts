/** What a stamp reading says: its state, the reasons it is not green, and the repository it is about (`project` names it, for the line that says "no verify declared for <project>"). */
export type VerifyReading = { state: "green" | "red" | "no-verify", reasons: string[], project: string };

/** The exit status of a `verify --check` run and its output; `status` is `null` when there is none. */
export type CheckOutcome = { status: number | null; stdout: string; stderr: string; };

/** Reads a file's text in a checkout, as `readFileSync` does. */
export type ManifestReader = (path: string, encoding: "utf8") => string;

/** The verify script a checkout declares, or `null` when it declares none, and the repository's name. */
export type VerifyDeclaration = { script: string | null; project: string; };

/** Where a refusal's body file is, `null` when the caller has none. */
export type RefusalWhere = { bodyFile: string | null; };
