import type { HerdrRun } from "../agents/herdr-agents.types.ts";
import type { OpenedPane, PaneRefusalCaused } from "./open-pane.types.ts";

/** The opening of a pane: what herdr answers, and the pane or refusal and the herdr calls it must give. */
export type OpenCase = { name: string; herdr: HerdrRun; answer: OpenedPane | PaneRefusalCaused; calls: string[] };
