/** What a call of a function that takes a path reads of the checkout: a read, a listing, a glob, a module resolution, a builtin request. */
import { dirname, isAbsolute } from "node:path";

import type { CwdOption, ModuleParent, WalkScopeState } from "../walk-scope.types.ts";
import { DECLARER_BUILTINS } from "./allowlists-and-refusal.ts";
import { unbounded } from "./observer-state.ts";
import { baseOf, repositoryPath } from "./project-tree.ts";

const GLOB_SYNTAX = /[*?[\]{}()!]/;

/**
 * A glob lists from its static prefix: `packages/{a,b}/src/**` walks `packages`.
 * @param state the observer's state, which the listings go into
 * @param pattern the glob, or a list of them
 * @param options the glob's options, whose `cwd` it resolves from
 */
export function recordGlob(state: WalkScopeState, pattern: unknown, options: CwdOption | undefined) {
  for (const each of [pattern].flat()) recordListing(state, staticPrefixOf(String(each)), baseOf(options?.cwd));
}

/**
 * A directory the process LISTED. Listing the root is walking the whole repository.
 * @param state the observer's state, which the listing goes into
 * @param target the directory the call was given
 * @param base the directory a relative path resolves from
 */
export function recordListing(state: WalkScopeState, target: unknown, base = process.cwd()) {
  const path = repositoryPath(target, base);
  if (path !== null) state.observedReads.add(path === "" ? unbounded("listed the repository root") : path);
}

function staticPrefixOf(pattern: string): string {
  const segments = pattern.split("/");
  const firstGlob = segments.findIndex((segment) => GLOB_SYNTAX.test(segment));
  return firstGlob === -1 ? pattern : segments.slice(0, firstGlob).join("/");
}

/**
 * Where `findPackageJSON` walked: from its start up to the manifest it found -- all of that directory.
 * @param state the observer's state, which the lookup goes into
 * @param found what `findPackageJSON` returned: a manifest's path, or nothing when it found none
 */
export function recordPackageLookup(state: WalkScopeState, found: unknown) {
  if (typeof found === "string") recordRead(state, dirname(found));
  else state.observedReads.add(unbounded("findPackageJSON found no manifest, having walked to the root"));
}

/**
 * A path the process opened, statted, copied or tested. The root itself is no population.
 * @param state the observer's state, which the read goes into
 * @param target the path, URL or descriptor the call was given
 * @param base the directory a relative path resolves from
 */
export function recordRead(state: WalkScopeState, target: unknown, base = process.cwd()) {
  const path = repositoryPath(target, base);
  if (path) state.observedReads.add(path);
}

/**
 * What a CommonJS `require`/`require.resolve` resolved to -- or, for a relative request that failed, where it looked.
 * @param state the observer's state, which the resolution goes into
 * @param pair the module request as it was written, and the module that made it
 * @param pair.0 the module request as it was written
 * @param pair.1 the module that made the request
 * @param resolved the path it resolved to, or undefined when it failed
 */
export function recordResolution(state: WalkScopeState, [request, parent]: unknown[], resolved: unknown) {
  if (typeof resolved === "string" && isAbsolute(resolved)) { recordRead(state, resolved); return; }
  const from = (parent as ModuleParent | undefined)?.filename;
  if (resolved === undefined && /^\.{0,2}\//.test(String(request))) {
    recordRead(state, String(request), typeof from === "string" ? dirname(from) : process.cwd());
  }
}

export function recordBuiltinRequest(state: WalkScopeState, [id]: unknown[]) {
  const name = String(id).replace(/^node:/, "");
  if (!Object.hasOwn(DECLARER_BUILTINS, name)) state.observedReads.add(unbounded(`getBuiltinModule("${name}"), not allowlisted`));
}
