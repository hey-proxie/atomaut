import type { Decision, ItemRef } from "../../ticket-port/port.ts";
import type { ChangeRef } from "../../ticket-port/port.types.ts";
import type { ArmingPort } from "../../work-gate/vocabulary.ts";

/** A decision the gate records on a pull request, with the item it was recorded on. */
export type PostedDecision = { ref: ItemRef; decision: Decision; };

/** The fake code-host port: the arms and the recorded decisions go through it. */
export type FakePort = { portFor: (scope: string) => ArmingPort; arms: ChangeRef[]; comments: PostedDecision[]; scopesAsked: string[] };

/** How the fake port misbehaves: the message each refused arm throws, the arms that read back "not armed", and whether recording a decision fails. */
export type FakePortOptions = { refuse?: Record<number, string>; notArmed?: number[]; failComment?: boolean };

/** The options of one tick: the fake port the arms go through, and the environment the switch is read from. */
export type TickOptions = { port?: FakePort; environment?: Record<string, string | undefined> };

/** What settling the unarmed pull requests leaves: the numbers it settled. */
export type SettledNumbers = { numbers: number[] };
