import type { MonitoringSettings } from "../settings/monitoring-settings.types.ts";

/** The monitoring settings of a test's board, given the address of its door. */
export type SettingsOf = (url: string) => Partial<MonitoringSettings> | null;
