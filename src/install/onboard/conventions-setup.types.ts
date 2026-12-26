import type { ConventionsStep } from "../programs/plugin-install.types.ts";
import type { Contract } from "../../ticket-mode/plugin-settings/plugin-contract.types.ts";

/** What setting up the conventions plugin gives: its install step, and the contract it provides. */
export type ConventionsSetup = { plugin: ConventionsStep | null; contract: Contract | null };

/** The ticket settings the conventions plugin adds: its keys, and the PR review skill the profile asks for. */
export type ConventionSettings = { pluginKeys: Record<string, unknown>; prReview: string | undefined };
