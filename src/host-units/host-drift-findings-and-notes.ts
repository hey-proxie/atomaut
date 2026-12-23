/**
 * The host's drift findings and notes, re-exported from the modules in `host-drift-findings-and-notes/` that hold them.
 */
export { HUMAN_ACCOUNT_ALLOWED, identityDrift } from "./host-drift-findings-and-notes/unit-identity-findings.ts";
export { ghSpawnReachedFrom, unitsSpendingGh } from "./host-drift-findings-and-notes/gh-spawn-reach.ts";
export { HUMAN_LOGIN_ON_HOST, humanLoginOnHost } from "./host-drift-findings-and-notes/host-gh-login-reading.ts";
export { codexTrustDrift, codexTrustedProjects } from "./host-drift-findings-and-notes/codex-trust-reading.ts";
export { compileCacheDrift, compileCacheNotes, declaredCompileCache, GLOBAL_ZSHENV } from "./host-drift-findings-and-notes/compile-cache-checks.ts";
export { defaultSystemctl, endedOnPurpose, failedUnits, systemdUserAvailable, unitDrift, unitState } from "./host-drift-findings-and-notes/systemd-unit-state.ts";
export { windowEnd } from "./host-drift-findings-and-notes/unit-window-end.ts";
export { orphanedUnits } from "./host-drift-findings-and-notes/orphaned-units-findings.ts";
export { addedOnSomeRef, defaultGit, orphanOrigin, retiredHere } from "./host-drift-findings-and-notes/orphan-origin-git.ts";
export { supersededHostScripts } from "./host-drift-findings-and-notes/superseded-host-scripts.ts";
export { credentialHelperDrift, GLOBAL_GITCONFIG, hostIdentityNotes } from "./host-drift-findings-and-notes/git-identity-notes.ts";
export { hostIdentityDrift, ownedIdentityFiles, requiredWrapper, WORKERS_README, wrapperFile, wrapperOf } from "./host-drift-findings-and-notes/identity-files-findings.ts";
export { seatWrapperNotes } from "./host-drift-findings-and-notes/seat-wrapper-notes.ts";
export { readToolVersionAgreement, toolVersionFindings } from "./host-drift-findings-and-notes/tool-version-findings.ts";
export { remedy } from "./host-drift-findings-and-notes/remedy-text.ts";
export type { Finding, InstalledCopyState, OrphanOrigin, OwnedIdentityFile, WindowEnd } from "./host-drift-findings-and-notes/finding-types.ts";
