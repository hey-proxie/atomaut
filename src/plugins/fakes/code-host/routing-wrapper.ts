// @ts-check
/**
 * The fake's routing wrapper: the text it writes as `gh`, and what it says of an installed one.
 */

import { join } from "node:path";

import type { CodeHostWrapper, WrapperInputs } from "../../contracts/code-host.ts";
import type { FakeWrapperState } from "../repository/code-host-fake-state.types.ts";

/**
 * The fake's routing wrapper (contract 1.3): the file is `<binDir>/gh` holding {@link fakeWrapperText}, it is stale when the installed text is not that text, and what it refuses and which App cannot
 * mint are the test's to say (`state`). Core's tests of installing, comparing and re-writing the wrapper run on it, so none renders GitHub's.
 */
export function wrapperOf(state: FakeWrapperState): CodeHostWrapper {
  return {
    file: (inputs) => ({ target: join(inputs.place.binDir, "gh"), mode: 0o755, expected: fakeWrapperText(inputs) }),
    appRoles: appRolesOf,
    refusal: () => state.refusal,
    divergence: (inputs, { target, installed }) => installed === null ? `there is no gh wrapper at ${target}` : (installed === fakeWrapperText(inputs) ? null : `${target} is not the fake's wrapper`),
    identityStale: (inputs, installed) => installed !== fakeWrapperText(inputs),
    mintFailure: (inputs, role) => (appRolesOf(inputs).includes(role) ? state.mintFailures[role] ?? null : null),
  };
}

/**
 * The fake's wrapper text for inputs: one line, naming the Apps the inputs declare.
 * @param inputs the wrapper's inputs
 */
const fakeWrapperText = (inputs: WrapperInputs): string => `#!/bin/sh\n# the fake code host's wrapper\nAPP_ROLES=${appRolesOf(inputs).join(" ")}\n`;

const appRolesOf = (inputs: WrapperInputs): string[] => Object.entries(inputs.identity).filter(([, identity]) => identity.mode === "github-apps").map(([role]) => role);
