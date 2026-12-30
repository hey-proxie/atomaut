import type { Plugin } from "../plugins-model.types.ts";

/**
 * What a plugin is and where it is, as one sentence.
 * @param plugin the plugin to describe
 */
export const placeOf = (plugin: Plugin): string => `${plugin.description} ${plugin.where}.`;
