import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
import { rateLimitedUntilIn } from "../app-token/rate-limit.ts";
import { githubRepositoriesOfAsync } from "../checks/checks.ts";
import { couldNotCheck } from "../checks/doctor-gh.ts";
import { asyncGhRunner, GhFailureError } from "../gh.ts";
import type { AsyncGh } from "../index.types.ts";
import { workerAccount } from "../stack/stack-extension.ts";
import { readRepositoryFlowsAsync } from "./merge-flow/listed-repositories.ts";
import type { RepositoryFlow } from "./merge-flow/listed-repositories.types.ts";
import { readOrganisationFlowsAsync } from "./merge-flow/organisation.ts";
import { ARM_WORKFLOW_PATH, MERGE_BOT_WORKFLOW_PATH } from "./merge-flow/workflow-files.ts";
import type { RateLimitNoting, Readings, Shortfall } from "./merge-flow-checks.types.ts";

const NAME = "merge flow";

/**
 * The repository `owner/name`'s settings page for pull requests, where "Allow auto-merge" is.
 * @param repository the repository, as `owner/name`
 */
const settingsOf = (repository: string): string => `https://github.com/${repository}/settings#merge-button-settings`;

/**
 * Whether a public repository's own flow is whole: auto-merge, the arm workflow, and an active ruleset with a merge queue that requires `gate`.
 * @param flow the repository's flow, as it was read
 */
const hasArmFlow = (flow: RepositoryFlow): boolean => flow.autoMerge && flow.armWorkflow && flow.mergeQueue && flow.gateRequired;

/**
 * Whether a repository has a merge flow: the arm flow, or, private, the merge bot. A private repository on GitHub Free is offered no ruleset or merge queue, so the merge bot is its flow.
 * @param flow the repository's flow, as it was read
 */
const hasMergeFlow = (flow: RepositoryFlow): boolean => hasArmFlow(flow) || (flow.private && flow.mergeBot);

/**
 * The command that applies the merge queue ruleset a repository's default branch holds, as the chairman's session runs it (the workers' account holds no admin).
 * @param repository the repository, as `owner/name`
 */
const applyRuleset = (repository: string): string => `\`gh api -X POST repos/${repository}/rulesets --input <(gh api -H "Accept: application/vnd.github.raw" repos/${repository}/contents/.github/rulesets/merge-queue-main.json)\``;

/** The owners of `repositories` (`owner/name`), each once, in order. */
const ownersOf = (repositories: readonly string[]): string[] => [...new Set(repositories.map((repository) => repository.split("/", 1)[0]))];

/**
 * The `merge flow` row: it passes when every repository of the organisations that own a clone of this host has a merge flow, and fails naming each repository that does not, and each one it could not read, with what to add.
 * Nothing on a host with no GitHub clone. The account is the workers' (the code host block's `gh.workers`), as the other rows read GitHub.
 * @param settings the plugin's settings, which name the workers' account
 * @param dependencies the plugin's dependencies, which give the clones and the environment
 */
export async function mergeFlowChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<PluginCheck[]> {
  const clones = await githubRepositoriesOfAsync(dependencies);
  if (clones.length === 0) return [];
  const account = workerAccount(settings.gh, dependencies.env);
  const run = asyncGhRunner(dependencies, { environment: account.GH_CONFIG_DIR === undefined ? {} : { GH_CONFIG_DIR: account.GH_CONFIG_DIR } });
  const noted = notingRateLimits(run);
  const readings = await readingsOf(ownersOf(clones), clones, noted.run);
  return [rowUnderLimit(readings, noted.until())];
}

/** What GitHub answers the listing of an owner that is a person's account, which is no failed read. */
const NOT_AN_ORGANISATION = /could not resolve to an organization/i;

/**
 * `run`, with the latest time a rate-limited call of its said to ask again, or null where none was or a call failed for another reason: the readings drop why a call failed.
 */
function notingRateLimits(run: AsyncGh): RateLimitNoting {
  const failures: (string | null)[] = [];
  const noting: AsyncGh = async (arguments_) => {
    try {
      return await run(arguments_);
    } catch (error) {
      failures.push(...timeSaidBy(error));
      throw error;
    }
  };
  return { run: noting, until: () => latestIfAllLimited(failures) };
}

/** The time the failed call of `error` said to ask again, null for another reason, and nothing for an answer that is no failure. */
function timeSaidBy(error: unknown): (string | null)[] {
  const said = error instanceof GhFailureError ? error.stderr : "";
  return NOT_AN_ORGANISATION.test(said) ? [] : [rateLimitedUntilIn(said)];
}

/** The latest of `failures`' times, or null where there is none or one of them is no rate limit. */
const latestIfAllLimited = (failures: readonly (string | null)[]): string | null => {
  if (failures.includes(null)) return null;
  return (failures as string[]).toSorted((a, b) => (a < b ? -1 : Number(a > b))).at(-1) ?? null;
};

/** {@link mergeFlowRow} of the `readings`, or a warning when it fails only for what a rate limit left unread `until` a time: a repository found without a flow, or a call that failed for another reason, still fails it. */
function rowUnderLimit(readings: Readings, until: string | null): PluginCheck {
  const row = mergeFlowRow(readings);
  const lacks = readings.repositories.some(({ flow }) => flow !== null && !hasMergeFlow(flow));
  if (until === null || lacks || row.ok) return row;
  return couldNotCheck(NAME, until);
}

/**
 * The `merge flow` row of what was read: it passes when every repository has a merge flow, and it fails naming each repository that does not, with what to add, each one it could not read, and each organisation it could
 * not list. A merge flow is a repository's settings, and reading one is the token's scope: an account's to grant, so no repair runs it.
 * @param readings what was read: each repository, and each owner whose repositories could not be listed
 * @param readings.repositories each repository the row judges, with its flow or null where it could not be read
 * @param readings.unlisted each owner whose repositories could not be listed
 */
export function mergeFlowRow({ repositories, unlisted }: Readings): PluginCheck {
  const names = repositories.map(({ repository }) => repository);
  const unread = repositories.flatMap(({ repository, flow }) => (flow === null ? [repository] : []));
  const without = repositories.flatMap(({ repository, flow }) => (flow === null || hasMergeFlow(flow) ? [] : { repository, flow }));
  if (unlisted.length === 0 && unread.length === 0 && without.length === 0) return wholeRow(names);
  return lackingRow({ names, unread, without, unlisted });
}

function wholeRow(names: readonly string[]): PluginCheck {
  return { name: NAME, ok: true, detail: `${names.join(", ")} have a merge flow (auto-merge, the merge queue ruleset requiring \`gate\` and ${ARM_WORKFLOW_PATH}, or, for a private repository, ${MERGE_BOT_WORKFLOW_PATH})`, fix: null };
}

function lackingRow(shortfall: Shortfall): PluginCheck {
  const { unread, without, unlisted } = shortfall;
  const details = [...without.map(({ repository, flow }) => lacking(repository, flow)), ...unread.map((repository) => `${repository}: could not be read`), ...unlisted.map((owner) => `${owner}: its repositories could not be listed`)];
  const fixes = fixesOf(shortfall);
  const said = summaryOf(shortfall);
  return { name: NAME, ok: false, detail: `${said.join("; ")}: ${details.join("; ")}`, fix: fixes.join(" | "), repair: { item: "access", says: "set up each repository's merge flow, or give the workers' token the scope to read it" } };
}

function fixesOf({ unread, without, unlisted }: Shortfall): string[] {
  return [
    ...without.map(({ repository, flow }) => whatToAdd(repository, flow)),
    ...unread.map((repository) => `${repository}: run \`gh api repos/${repository} --jq .allow_auto_merge\` with the workers' GH_CONFIG_DIR to see why`),
    ...unlisted.map((owner) => `${owner}: run \`gh api orgs/${owner}/repos --jq '.[].name'\` with the workers' GH_CONFIG_DIR to see why`),
  ];
}

function summaryOf({ names, unread, without, unlisted }: Shortfall): string[] {
  return [
    ...(without.length === 0 ? [] : [`${without.length} of ${names.length} repositories have no merge flow, so an approved pull request in one waits for a person`]),
    ...(unread.length === 0 ? [] : [`${unread.length} of ${names.length} could not be read`]),
    ...(unlisted.length === 0 ? [] : [`${unlisted.length} organisation${unlisted.length === 1 ? "" : "s"} could not be listed`]),
  ];
}

/**
 * What a repository without a flow needs, said as the fix: for a private one with no arm workflow the merge bot with its gate and policy, else each part of the arm flow it lacks.
 * @param repository the repository, as `owner/name`
 * @param flow the repository's flow, as it was read
 */
function whatToAdd(repository: string, flow: RepositoryFlow): string {
  if (flow.private && !flow.armWorkflow) return `${repository}: add ${MERGE_BOT_WORKFLOW_PATH} with its \`gate\` check and \`.github/chainguard/merge-bot.sts.yaml\` (copy a11ign/plugin's flow, A11-291; a private repository on GitHub Free has no ruleset, so no arm bot; a person merges that first pull request)`;
  const add = [
    ...(flow.armWorkflow ? [] : [`add ${ARM_WORKFLOW_PATH} with its \`gate\` check, \`.github/rulesets/merge-queue-main.json\` and \`.github/chainguard/auto-arm.sts.yaml\` (copy a11ign/announcement-emulator's flow, A11-237; a person merges that first pull request)`]),
    ...(flow.autoMerge ? [] : [`turn on "Allow auto-merge" (${settingsOf(repository)}, or \`gh api -X PATCH repos/${repository} -F allow_auto_merge=true\`)`]),
    ...(flow.mergeQueue ? [] : [`apply the ruleset: ${applyRuleset(repository)}`]),
    ...(!flow.mergeQueue || flow.gateRequired ? [] : ["add `gate` to the merge queue ruleset's required checks"]),
  ];
  return `${repository}: ${add.join("; ")}`;
}

/**
 * What a repository lacks, as the row's detail says it: a private one with no arm workflow lacks the merge bot, any other the parts of the arm flow.
 * @param repository the repository, as `owner/name`
 * @param flow the repository's flow, as it was read
 */
function lacking(repository: string, flow: RepositoryFlow): string {
  if (flow.private && !flow.armWorkflow) return `${repository}: no ${MERGE_BOT_WORKFLOW_PATH} on its default branch (private)`;
  const missing = [
    ...(flow.autoMerge ? [] : ["auto-merge is not allowed"]),
    ...(flow.armWorkflow ? [] : [`no ${ARM_WORKFLOW_PATH} on its default branch`]),
    ...(flow.mergeQueue ? [] : ["no active ruleset with a merge queue"]),
    ...(flow.gateRequired ? [] : ["`gate` is not a required check"]),
  ];
  return `${repository}: ${missing.join(", ")}`;
}

/**
 * The repositories of `owners`: every repository of each owner that is an organisation, but the archived ones, and the repositories of `clones` the owner's listing does not hold, read by name. An organisation that
 * could not be listed is named in `unlisted`, and its repositories of `clones` are read by name, so a failed listing never passes the row and never hides what a cloned repository lacks.
 * The organisation is listed, not a declared list: a repository made tomorrow fails the row until it is set up, although no clone or file names it.
 * @param owners the owners to read, each once
 * @param clones the repositories this host has a clone of, as `owner/name`
 * @param run the asynchronous executor each `gh` call goes through
 */
export async function readingsOf(owners: readonly string[], clones: readonly string[], run: AsyncGh): Promise<Readings> {
  const ofOwners: Readings[] = [];
  for (const owner of owners) ofOwners.push(await readingsOfOwner(owner, clones, run));
  return { repositories: ofOwners.flatMap((own) => own.repositories), unlisted: ofOwners.flatMap((own) => own.unlisted) };
}

/**
 * The readings of one `owner`: its listing, and the repositories of `clones` the listing does not hold read by name through `run`. The owner is `unlisted` when it could not be listed.
 * An archived repository takes no pull request, so it is passed over. An owner that is a person's account is never listed: only the repositories its clones name are read.
 * @param owner the owner to read
 * @param clones the repositories this host has a clone of, as `owner/name`
 * @param run the asynchronous executor each `gh` call goes through
 */
async function readingsOfOwner(owner: string, clones: readonly string[], run: AsyncGh): Promise<Readings> {
  const listing = await readOrganisationFlowsAsync(owner, run);
  const listed = Array.isArray(listing) ? listing : [];
  const held = new Set(listed.map(({ repository }) => repository.toLowerCase()));
  const byName = clones.filter((repository) => repository.toLowerCase().startsWith(`${owner.toLowerCase()}/`) && !held.has(repository.toLowerCase()));
  const read = byName.length === 0 ? {} : await readRepositoryFlowsAsync(byName, run);
  const repositories = [...listed.flatMap(({ repository, archived, flow }) => (archived ? [] : { repository, flow })),
    ...byName.flatMap((repository) => (read[repository]?.archived === true ? [] : { repository, flow: read[repository]?.flow ?? null }))];
  return { repositories, unlisted: listing === null ? [owner] : [] };
}

