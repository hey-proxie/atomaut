import type { PluginCheck } from "../../../../src/plugins/manifest/doctor.types.ts";
import { GhFailureError } from "../../gh.ts";
import type { Access } from "../preflight-checks.types.ts";
import type { Attempt } from "./rows.types.ts";

/** Something only a person can do on GitHub, so the row names it and no repair runs it. Its message, which a repair that met it prints, is why and what they do. */
export class NeedsPersonError extends Error {
  override name = "NeedsPersonError";
  readonly why: string;
  readonly says: string;
  constructor(why: string, says: string, options?: ErrorOptions) {
    super(`${why}: ${says}`, options);
    this.why = why;
    this.says = says;
  }
}

/** The `gh` refusals that are a missing permission or scope, which a person grants. A rate limit is none of them. */
const REFUSED_PERMISSION = /resource not accessible|not been granted the required scopes|does not have (?:the correct )?permissions?|insufficient[_ ]scopes|must have admin rights/i;

export const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });

export const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** A failing row `name` of `detail` whose fix is a person's, as `says` it. */
export const leftForPerson = (name: string, detail: string, says: string): PluginCheck => ({ ...failed(name, detail, says), repair: { item: "access", says } });

/** What `work` answers, with a permission GitHub refuses it thrown as the person's to grant, in the words of `access`. */
export async function refusalIsAPersons<T>(access: Access, work: Attempt<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (REFUSED_PERMISSION.test(reasonOf(error))) throw new NeedsPersonError(`GitHub refused (${reasonOf(error)})`, access.grant, { cause: error });
    throw error;
  }
}

/** The first line that says why `error` happened: what `gh` printed, or the error's own message. */
export function reasonOf(error: unknown): string {
  const text = error instanceof GhFailureError ? error.stderr : (Error.isError(error) ? error.message : String(error));
  return text.split("\n").find((line) => line.trim() !== "")?.trim() ?? "no reason given";
}

/** Where a person installs the App `slug` on `owner`. */
export const installWords = (slug: string, owner: string): string => `install ${slug} on ${owner}: https://github.com/apps/${slug}/installations/new`;
