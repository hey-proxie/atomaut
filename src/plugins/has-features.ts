import type { Offering } from "./has-features.types.ts";

/**
 * Whether `plugin` has every one of the optional `features`. Where it says yes, the plugin's type says so too, and a function that needs a feature asks for an {@link Offering} rather than trusting its caller.
 * @param plugin a tracker, a code host or a reviewer
 * @param features the names of the optional features asked for
 */
export const hasFeatures = <Plugin extends object, Feature extends keyof Plugin>(plugin: Plugin, ...features: readonly Feature[]): plugin is Offering<Plugin, Feature> => features.every((feature) => plugin[feature] !== undefined);
