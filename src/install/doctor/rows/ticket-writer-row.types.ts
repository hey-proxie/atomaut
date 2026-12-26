import type { PluginContract } from "../../../ticket-mode/plugin-settings/plugins.ts";
import type { SkillRef } from "../../../ticket-mode/plugin-settings/plugin-contract.types.ts";
import type { Check } from "./check-row.types.ts";

/** A tracker's connector lists in the host file: the path of the list, and what it holds. */
export type ConnectorList = [string[], readonly unknown[]];

/** A loaded plugin's contract, with the skill reference the writer's run names it by. */
export type NamedWriter = PluginContract & { ref: SkillRef };

/** What a test reads from the ticket writer's check: the check, and how many times the install record was asked. */
export type TicketWriterRun = { check: Check; asked: number };
