/** What the trust code reads of the machine: the environment (`CODEX_HOME`, `HOME`) and the host file's checkouts by repository name. */
export type TrustSeams = Readonly<{ env: Readonly<Record<string, string | undefined>>; clones: Readonly<Record<string, string>> }>;

/** Codex's config as it can be read: its text, what it parses to and what it holds under `projects`, or the refusal that names why it cannot be used. A file that does not exist reads as empty. */
export type TrustConfig = Readonly<{ file: string; text: string; parsed: Readonly<Record<string, unknown>>; projects: Readonly<Record<string, unknown>> }> | TrustRefusal;

/** The refusal that names the config file and why it cannot be used. */
export type TrustRefusal = Readonly<{ file: string; refusal: string }>;

/** What `ensureTrusted` did: added an entry, found one and left it, found the root is not the host file's, or refused the file. */
export type Ensured =
  | Readonly<{ kind: "added"; root: string; file: string }>
  | Readonly<{ kind: "present"; root: string; file: string; level: string }>
  | Readonly<{ kind: "not-host"; root: string; reason: string }>
  | Readonly<{ kind: "refused"; file: string; reason: string }>;

/** A host repository Codex does not trust, with the `trust_level` it holds (`"absent"` for no entry). */
export type UntrustedRepository = { root: string; level: string };

/** The untrusted host repositories of a config file, or the refusal that names the file when it cannot be read. */
export type UntrustedHostRead = { file: string; untrusted: UntrustedRepository[] } | { file: string; refusal: string };

/** A config as it was read and parsed, before its `projects` table is checked. */
export type ParsedTrustConfig = Readonly<{ file: string; text: string; parsed: Record<string, unknown> }>;

/** The `projects` table of a config, or the refusal when `projects` is something other than a table. */
export type ProjectsOfConfig = { projects: Record<string, unknown> } | { refusal: string };

/** A trust entry about to be written: the file, the text that holds the entry and the canonical root it trusts. */
export type TrustEntryWrite = Readonly<{ file: string; text: string; root: string }>;

/** The text with a new trust entry added, and what the check must find unchanged apart from that entry. */
export type UnsafeAppendCheck = Readonly<{ before: Readonly<Record<string, unknown>>; appended: string; root: string; file: string }>;

/** Writes the text of a Codex config for the clone a test calls `alpha`. */
export type AlphaConfigText = (alpha: string) => string;

/** Codex's configuration as parsed, as far as a test reads it. */
export type CodexToml = { model?: unknown; projects: Record<string, { trust_level?: string }> };
