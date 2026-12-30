import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { SettledPulls } from "../outcome-file.types.ts";

/** A finished run, the lists its outcome file is to carry, and their JSON, which is what the pass remembers. */
export type DueLists = Readonly<{ entry: Entry; settled: SettledPulls; lists: string }>;
