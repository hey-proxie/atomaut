/** A doctor row of the plugin, passed or failed, and the words its parts share. */

import type { PluginCheck } from "../../../src/plugins/manifest/doctor.types.ts";

export const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
export const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });
export const AGAIN_FIX = "fix what it names, then run `atomaut doctor` again";
export const messageOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));

/** `value` without the spaces around it, or null when it is no text or blank. PURE. */
export const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
