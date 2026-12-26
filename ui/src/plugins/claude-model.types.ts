import type { PluginsAnswer } from "../api/types.ts";
import type { Tone } from "./plugins-model.types.ts";
/** One Claude plugin of the plugins answer, as the server lists it. */
export type ClaudePlugin = PluginsAnswer["claude"]["plugins"][number];

/** One line of a Claude plugin's health: what is found, how it reads, and, when a fix is to be run, the sentence that names it. */
export type HealthLine = Readonly<{ tone: Tone; text: string; fix: string | null }>;

/** A need of a Claude plugin's contract, and whether this machine meets it. */
export type Need = Readonly<{ label: string; value: string; tone: Tone; text: string }>;

/** Whether Claude Code's install record can be read on this machine. */
export type InstallRecord = Readonly<{ readable: boolean }>;

/** The Claude plugin a skill comes from, and the skill a job should use. */
export type SkillChoice = { plugin: ClaudePlugin; skill: string };
