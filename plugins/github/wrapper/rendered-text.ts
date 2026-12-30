/** The default of `APP_ROLES` in a rendered wrapper, the one place a role table is written as a list. */
const WRAPPER_ROLE_DEFAULT = /^APP_ROLES=\$\{A11Y_APP_ROLES-([^}\n]*)\}$/m;

/** An arm of `app_declared()`: one role, one app. A table with no arm mints nothing, whatever `APP_ROLES` says. */
const WRAPPER_APP_ARM = /^ {4}[a-z]+\) app_id=/gm;

/** The minter's path, as the rendered wrapper names it: the one default the mint reads. */
export const WRAPPER_MINT_SCRIPT = /^ {2}app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-([^}\n]+)\}$/m;

/** The defaults of the two scripts a rendered wrapper RUNS: the App minter and the authoring switch's flag script (`${TMPDIR:-/tmp}` is a scratch file, not a script). */
export const WRAPPER_SCRIPT_DEFAULTS = /\$\{(?:A11Y_APP_TOKEN_SCRIPT|A11Y_GH_FLAG_SCRIPT):-([^}\n]+)\}/g;

/** The two places the wrapper carries the identity: the roles line and the `app_declared()` body. */
const WRAPPER_APP_ROLES = /^APP_ROLES=.*$/m;

const WRAPPER_APP_DECLARED = /^app_declared\(\) \{\n[\s\S]*?\n\}$/m;

/**
 * The programs a rendered wrapper runs, as the paths it defaults them to: the minter and the authoring switch's script.
 *
 * @param text the rendered wrapper's text
 */
export const programsOf = (text: string): string => text.matchAll(WRAPPER_SCRIPT_DEFAULTS).map(([, path]) => path).toArray().join("\n");

/**
 * The identity a rendered wrapper carries, as the text of those two places, or `null` for a wrapper that has neither (a copy from before #4900). Compared as TEXT so the comparison and the
 * render cannot disagree: both are the one template filled by {@link valuesOf}.
 *
 * @param text the wrapper's text
 */
export function wrapperIdentity(text: string): string | null {
  const roles = WRAPPER_APP_ROLES.exec(text)?.[0];
  const declared = WRAPPER_APP_DECLARED.exec(text)?.[0];
  return roles === undefined || declared === undefined ? null : `${roles}\n${declared}`;
}

/**
 * The roles a rendered or installed wrapper routes to an App: `[]` for an empty table, and `null` for text with no role table at all (a copy from before #4900).
 *
 * @param text the rendered or installed wrapper's text
 */
export function wrapperRoles(text: string): string[] | null {
  const roles = WRAPPER_ROLE_DEFAULT.exec(text)?.[1];
  if (roles === undefined) return null;
  return text.matchAll(WRAPPER_APP_ARM).toArray().length === 0 ? [] : roles.split(" ").filter((role) => role !== "");
}
