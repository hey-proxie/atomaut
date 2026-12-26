import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import type { PinGit } from "../../lib/git/pin-git.types.ts";

/** A repository a pin-ratchet test builds in memory: its directory, the repository that holds it and the git that reads it. */
export type PinFixture = { directory: string; repo: MemoryRepository; git: PinGit };

/** What `judgePin` hands a scan of the base: the paths the change touched, or `null` when it cannot say. */
export type BaseScanReading = { changed: Set<string> | null };
