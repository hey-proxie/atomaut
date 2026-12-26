import type { HoldCase } from "../../holds/person-hold.fixtures.ts";

/** A pull request as the stub `gh` answers it: its timeline, the head it is at, and whether it is a draft. */
export type Held = { events: HoldCase["events"]; head?: string; isDraft?: boolean };

/** What one run of the arming step left: its exit status, its output, and the `gh` writes it made. */
export type Ran = { status: number | null; out: string; writes: string[] };
