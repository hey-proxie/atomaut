/** Claude Code's global config, as far as trust goes: the rest of it is kept as it was read. */
export type ClaudeConfig = Readonly<Record<string, unknown>>;

/** What a write may be told: `beforeSwap` runs between the temp file's write and the read that decides the swap, where a test puts another writer. */
export type TrustWrite = Readonly<{ path: string; beforeSwap?: () => void }>;

/** Where {@link ensureTrusted} writes, and what it trusts: `afterWrite` runs after each write and before its read-back, where a test puts a writer that puts back an older copy. */
export type TrustCheck = Readonly<{ path: string; roots: readonly string[]; afterWrite?: () => void }>;

/** Takes the folders to trust and records them in the config. */
export type TrustRecorder = (directories: readonly string[]) => void;

/** The step run between a temp file's write and the read that decides the swap, where a test puts another writer. */
export type BeforeSwap = () => void;

/** One swap of the config: its path, what it held before, the config to write, and the step before the swap. */
export type SwapIn = Readonly<{ target: string; before: string | null; config: ClaudeConfig; beforeSwap: BeforeSwap }>;

/** The rename of a temp file over the config, kept only while the config still reads as it did. */
export type RenameUnlessRaced = Readonly<{ target: string; temp: string; before: string | null; beforeSwap: BeforeSwap }>;

/** A config with the folders trusted in it, and whether any was added. */
export type TrustedConfig = { config: ClaudeConfig; changed: boolean };

/** The config and the folders a claude-trust test writes with `configDirectory`. */
export type TestConfig = { directory: string; path: string };
