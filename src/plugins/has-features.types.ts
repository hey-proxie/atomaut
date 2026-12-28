/** A plugin `Plugin` that has the optional features `Feature`, so each may be called. */
export type Offering<Plugin, Feature extends keyof Plugin> = Plugin & Required<Pick<Plugin, Feature>>;
