import type { FakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { World } from "./own-pr-health-fixture.ts";

/** Receives one line a lookup says it could not read. */
export type DependencyLog = (line: string) => void;

/** The fields a test sets on a pull request the fake world holds, over its plain defaults. */
export type PullOverrides = { state?: "OPEN" | "MERGED" | "CLOSED"; closes?: number[]; files?: string[]; reviewDecision?: string | null; headRefOid?: string };

/** The options of one held row: the fake world it goes in, the session holding it, its number, and the fields that differ. */
export type HeldRowOptions = { world: World; session: string; number: number; over?: Partial<FakeRow> };
