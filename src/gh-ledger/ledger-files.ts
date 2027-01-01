/**
 * Where the `gh` wrapper writes its call ledgers.
 * @module
 */
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * The `gh` call ledgers `plugins/github/wrapper/gh` writes (#3466): one per account, in the config directory the wrapper routes that account to. An account that never called has none, and the ingest says so.
 * @param home the home directory the account folders are in
 */
export const ghLedgerFiles = (home: string = homedir()) => [join(home, "workers", "gh"), join(home, "leads", "gh"), join(home, ".config", "gh")].map((directory) => join(directory, "gh-calls.tsv"));
