/**
 * The findings for the account a shipped unit acts as: a `.service` that declares no `GH_CONFIG_DIR`, and one that declares the person's own config directory.
 */
import { homeHostConfig } from "../../host/host-config.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { identityDeclarations, leadsDirectory, REPO_ROOT, shippedUnitNames, shippedUnitText, workersDirectory } from "../shipped-unit-texts-and-declarations.ts";
import { unitsSpendingGh } from "./gh-spawn-reach.ts";
import type { UnitsSpendingGhDependencies } from "./gh-spawn-reach.types.ts";
import type { Finding } from "./index.types.ts";
import type { HumanAccountInput, IdentityDriftDependencies } from "./unit-identity-findings.types.ts";

/**
 * UNITS THAT MAY ACT AS THE HUMAN ACCOUNT, each with the reason. EMPTY, and that is the point (chairman,
 * #1950, #2332): the one entry there was, the corpus release, moved to `a11ign-ai-leads` once that account
 * had write on `a11ign/corpus-backups`. An entry needs `ceo`'s ruling, so it is a line in a reviewed file
 * rather than an `Environment=` line nobody reads.
 * @type {Record<string, string>}
 */
export const HUMAN_ACCOUNT_ALLOWED: Record<string, string> = {};

/**
 * The findings: a unit that never says as whom (so it gets the fallback account), spawning `gh` or not (#3643), and a
 * unit that says the answer is the PERSON, which no unit may since #2332 unless a named entry says why.
 * @param dependencies the shipped units to check, and `humanAllowed`, the units that may act as the person
 */
export function identityDrift(dependencies: IdentityDriftDependencies = {}): Finding[] {
  return [...undeclaredIdentity(dependencies), ...humanAccountDeclared(dependencies)];
}

/**
 * EVERY SHIPPED `.service` THAT DECLARES NO `GH_CONFIG_DIR` (#3643), whether or not a `gh` spawn is reachable from it. Reach analysis
 * answers "does it spend a rate limit TODAY"; it cannot answer "is it one `pnpm run` from doing so", and a unit that spawns nothing
 * it can see still acts as the person the moment a script it starts grows a `gh` call. `a11ign-corpus-snapshot.service` read clean
 * on exactly that footing while it acted as the chairman with admin.
 * @param dependencies @returns {Finding[]}
 */
function undeclaredIdentity(dependencies: UnitsSpendingGhDependencies): Finding[] {
  const spending = new Map(unitsSpendingGh(dependencies).map((u) => [u.unit, u]));
  return shippedUnitNames(dependencies)
    .filter((unit) => unit.endsWith(".service") && declaredConfigDirectory(String(shippedUnitText(unit, dependencies))) === null)
    .map((unit) => ({ unit, problem: "NO IDENTITY DECLARED",
      detail: `${undeclaredReach(spending.get(unit))} A systemd unit has no \`HERDR_WORKSPACE_ID\`, so the \`gh\` wrapper `
        + "falls back to `~/.config/gh` -- a person's account -- and the unit spends a human's rate limit (or acts with "
        + `a human's admin) and refuses silently when it runs out (#1974). Add \`Environment=GH_CONFIG_DIR=${workersDirectory(dependencies)}/gh\` `
        + `to the unit, or \`${leadsDirectory(dependencies)}/gh\` where the job needs the write access the workers account lacks `
        + "(the corpus backup's own comment is the worked example), then run `pnpm run host:install`." }));
}

/**
 * The account a unit DECLARES: the LAST `GH_CONFIG_DIR` its `Environment=` lines leave in force (systemd
 * applies them in order), or `null` when it declares none.
 * @param unitText @returns {string | null}
 */
function declaredConfigDirectory(unitText: string): string | null {
  const declared = identityDeclarations(unitText);
  return declared.at(-1)?.value ?? null;
}

/**
 * Why an undeclared unit is a finding, from what `unitsSpendingGh` read of it: a spawn found, a command it could not follow, or
 * NOTHING -- which is still a finding, because declaring is cheap and "no spawn reached" is a reading at a moment (#3643).
 * @param spends @returns {string}
 */
function undeclaredReach(spends: ReturnType<typeof unitsSpendingGh>[number] | undefined): string {
  if (spends === undefined) {
    return "It reaches no `gh` spawn this repository can read, and it carries no `Environment=GH_CONFIG_DIR=...` line anyway.";
  }
  const { via, opaque } = spends;
  return `${opaque
    ? `It starts \`${via}\`, which this repository does not ship and cannot read, so whether it `
      + "spawns `gh` is UNKNOWN rather than no (#1993)"
    : `It reaches a \`gh\` spawn (via ${via.replace(`${REPO_ROOT}/`, "")})`} and carries no \`Environment=GH_CONFIG_DIR=...\` line.`;
}

/**
 * EVERY SHIPPED `.service`, not only the ones that reach `gh`: a unit that declares the person's config and
 * spawns nothing today is one `pnpm run` away from spending it. The chairman's rule (#1950) is that no agent
 * acts as them unless something explicitly asks, and a unit is an agent.
 * @param dependencies the shipped units and the host, with `humanAllowed` the units exempt from this rule
 */
function humanAccountDeclared(dependencies: IdentityDriftDependencies = {}): Finding[] {
  const { humanAllowed = HUMAN_ACCOUNT_ALLOWED } = dependencies;
  const humanConfig = humanConfigDirectory((dependencies.host ?? homeHostConfig()).home);
  return shippedUnitNames(dependencies)
    .filter((unit) => unit.endsWith(".service") && !Object.hasOwn(humanAllowed, unit))
    .flatMap((unit) => humanAccountOf(unit, { dependencies, humanConfig }));
}

function humanAccountOf(unit: string, { dependencies, humanConfig }: HumanAccountInput): Finding[] {
  const directory = declaredConfigDirectory(String(shippedUnitText(unit, dependencies)));
  if (directory === null || !humanConfig.test(directory)) return [];
  return [{ unit, problem: "DECLARES THE HUMAN ACCOUNT",
    detail: `it sets \`GH_CONFIG_DIR=${directory}\`, the person's own login (which has ADMIN). No agent acts as `
      + `the chairman unless something explicitly asks (#1950): use \`${workersDirectory(dependencies)}/gh\` `
      + `(a11ign-ai-workers) or \`${leadsDirectory(dependencies)}/gh\` (a11ign-ai-leads, write on ${homeProjectDeclaration().repo} and `
      + "a11ign/corpus-backups), or add the unit to HUMAN_ACCOUNT_ALLOWED in unit-identity-findings.ts with the "
      + "ruling that says why." }];
}

/**
 * The person's own `gh` config, however a unit spells the home directory -- or an EMPTY value, which
 * declares nothing (`GH_CONFIG_DIR=` reads as unset to the wrapper, so it routes as a shell with no
 * workspace id: the person). The home is the HOST's (`host.json`), never a literal.
 * @param home the person's home directory, from the host's config
 */
function humanConfigDirectory(home: string) {
  const escaped = RegExp.escape(home);
  return new RegExp(String.raw`^(?:|(?:${escaped}|%h|\$HOME|~)/\.config/gh/?)$`);
}
