import type { ConfigView, TicketView } from "../../api/types.ts";

/** The inputs of what the shell derives from the tickets: the tickets read, the config and the project chosen. */
export type DerivedInputs = Readonly<{ ticketsData: TicketView[] | null; ticketsReadData: TicketView[] | null; extra: readonly TicketView[]; configData: ConfigView | null; picked: string | null; projectNames: readonly string[] | null; read: ReadonlySet<string>; rememberedProject: string | null }>;
