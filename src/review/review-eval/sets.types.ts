import type { Label } from "./reply-verdict.types.ts";

/** One pull request of a set: `repo` is `owner/name`, `label` the blind verdict, `recorded` a folder of the recorded pull requests (HEY-302), `decided` one replayed with its ticket's `decision.md`, and `asReviewer` one asked with the reviewer plugin's words too (HEY-452). */
export type EvalPr = { repo: string; number: number; label: Label; recorded?: string; decided?: boolean; asReviewer?: boolean; };
