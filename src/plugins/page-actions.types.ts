import type { PageAction } from "./page-actions.ts";
import type { GivenSettings } from "./manage.types.ts";
/** What a request did: the sentence that says it, when it is in force, and the file the save kept (null when nothing was changed, so nothing was saved). */
export type ActionDone = Readonly<{ said: string; changed: boolean; inForce: readonly string[]; backup: string | null }>;

/**
 * What a request to act on a plugin asks: the action, the plugin, the `base` of the file it changes as the page last read it, and the confirmation of the actions that need one. `settings` is
 * what an install was given for the settings its manifest asks at install (`atInstall`, HEY-239), trimmed, or undefined when the request carried none. The page asks the person to confirm a
 * replacing install first, and the request that names the replaced plugin carries that confirmation as `confirmed`.
 */
export type ActionRequest = Readonly<{ action: PageAction; name: string; base: string; confirmed: boolean; settings?: GivenSettings }>;
