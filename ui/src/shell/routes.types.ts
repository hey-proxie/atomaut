import type { SETTINGS_SECTIONS } from "./routes.ts";

/** A section of Settings, by its id in the order the boards list them. */
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];

/** The page a route shows: Tickets, Runs, one run, Outcomes, Lessons, or a section of Settings. */
export type Page = "tickets" | "runs" | "run" | "outcomes" | "lessons" | SettingsSection;
