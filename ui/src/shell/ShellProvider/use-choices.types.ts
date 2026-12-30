import type { Client } from "../../api/client.ts";
import type { ConfigView, TicketView } from "../../api/types.ts";
import type { Poll } from "../../api/use-poll.types.ts";
import type { ScopeReads } from "../use-scope-reads.types.ts";

/** The inputs of the shell's choices: the client, the config and the tickets read. */
export type ChoicesInputs = Readonly<{ client: Client; config: Poll<ConfigView>; ticketsRead: Poll<TicketView[]> }>;

/** The inputs of the shell's picks: whether projects are on, what is read, and what is chosen. */
export type PicksInputs = Readonly<{ projectsOn: boolean; projectNames: readonly string[] | null; rememberedProject: string | null; configData: ConfigView | null; scopeChoice: string | null; refusal: ScopeReads["refusal"] }>;
