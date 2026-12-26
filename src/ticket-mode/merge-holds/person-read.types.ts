import type { PersonHold } from "../../holds/person-hold.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";

/**
 * The pull request's state and the person's hold on it; or `unread` when the code host could not be asked, so what was last known stands; or `untold` when this code host gives no events of a pull request (contract 4.14), so it never says.
 */
export type PersonHoldRead = Readonly<{ state: PullRecord["state"]; hold: PersonHold | null }> | "unread" | "untold";
