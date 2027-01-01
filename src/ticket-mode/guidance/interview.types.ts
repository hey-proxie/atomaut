import type { Prompts } from "../../install/prompts/prompts.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";

/** What the interview is given: the checkout it writes into, how it asks and where it says what it did. Apart from `guidance.types.ts`, which the board UI's type program reaches without the prompt library installed. */
export type Interview = Readonly<{ root: string; prompts: Pick<Prompts, "text" | "confirm">; say: (line: string) => void }>;

/** What `atomaut guidance` is run with. */
export type GuidanceCommand = Readonly<{ cwd: string; interactive: boolean; prompts: Interview["prompts"]; today: string; say: Interview["say"]; host: () => Pick<TicketSettings, "stateDir" | "clones">; now: () => number }>;
