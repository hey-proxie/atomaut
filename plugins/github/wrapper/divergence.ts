import type { WrapperInputs } from "../../../src/plugins/contracts/code-host.ts";
import type { DivergentRolesInput, FoundWrapper } from "./divergence.types.ts";
import { appRolesOf } from "./render.ts";
import { programsOf, wrapperIdentity, wrapperRoles } from "./rendered-text.ts";

export function divergenceOf(inputs: WrapperInputs, found: FoundWrapper, expected: string | null): string | null {
  if (expected === null) return "the repository's gh wrapper could not be read, so this host cannot be compared to it";
  if (found.installed === null) return `there is no gh wrapper at ${found.target}`;
  if (found.installed === expected) return null;
  return divergentRolesOf({ inputs, target: found.target, installed: found.installed, expected });
}

function divergentRolesOf(input: DivergentRolesInput): string {
  const { inputs, target, installed, expected } = input;
  const declared = appRolesOf(inputs);
  const named = wrapperRoles(installed) ?? [];
  if (named.length === 0 && declared.length > 0) {
    return `${target} names no App role, but host.json declares ${declared.join(", ")}, so no App token is minted for any of them`;
  }
  return wrapperIdentity(installed) === wrapperIdentity(expected)
    ? `${target} is not the wrapper this repository renders from host.json, though its App roles agree`
    : `${target} names ${named.join(", ") || "no App"}, and host.json declares ${declared.join(", ") || "no App"}`;
}

export function isIdentityStale(inputs: WrapperInputs, installed: string, expected: string | null): boolean {
  if (expected === null) return false;
  const wanted = wrapperIdentity(expected);
  if (wanted === null) return false;
  const has = wrapperIdentity(installed);
  if (has === null && appRolesOf(inputs).length === 0) return false;
  if (has !== wanted) return true;
  return appRolesOf(inputs).length > 0 && programsOf(installed) !== programsOf(expected);
}
