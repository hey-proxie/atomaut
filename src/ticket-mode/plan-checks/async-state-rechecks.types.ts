import type { poolFixture } from "../pool/pool-fixture.ts";

/** What runs inside each herdr answer of a restarted pool: the call's arguments and the fixture that answers them. */
export type HerdrHook = (arguments_: string[], made: ReturnType<typeof poolFixture>) => void;

/** Whether the run is stopped while herdr answers. */
export type StopsItOption = { stopsIt: boolean };

/** Whether the run is parked while herdr lists the workspaces. */
export type ParksItOption = { parksIt: boolean };

/** Whether the run is ended while herdr closes its workspace. */
export type EndsItOption = { endsIt: boolean };
