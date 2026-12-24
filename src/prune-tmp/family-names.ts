/**
 * The names the janitor's families are read from: the scratchpad root, the fixture prefixes, the review prefixes and the doomed prefix, and the functions that say which family a name belongs to.
 */
import { sep } from "node:path";

/** Where session scratchpads live, relative to the tmp root: `<tmp>/claude-1000/<project>/<uuid>`. */
export const SCRATCHPAD_ROOT = "claude-1000";

/** The scratchpad root under any uid (`claude-1000`, `claude-1001`): the aged family leaves every one of them alone. */
const SCRATCHPAD_ROOT_NAME = /^claude-\d+$/;

/** `<root>/<project>/<uuid>`: the depth at which a scratchpad belongs to ONE session. */
const SCRATCHPAD_DEPTH = 3;

/**
 * The directory-name prefixes the test fixtures on this host make directly under `/tmp` (`mkdtemp(join(tmpdir(), "<prefix>"))`),
 * each read off the host's measured pile AND found in the file that makes it (a test, or the source it calls), of a repository on this host, so a name here is a fixture and
 * not a guess. The first seven are the ones #3848 names; the rest of the first group are the next largest on 2026-10-06. The groups
 * after it were read off the pile of 2026-10-17 (A11-60), one group per repository that makes them.
 * A fixture family not listed is UNRECOGNISED and left alone: the private TMPDIR of #3854 is what stops the long tail, this list is
 * only what clears the pile. `nvda-zip-` also takes the `nvda-zip-empty-` directories, whose name is `nvda-zip-` then `empty-`.
 */
export const FIXTURE_PREFIXES = [
  "verify-stamp-test-", "pr-review-verdict-", "host-units-", "ingest-state-", "closes-check-", "trace-weekly-", "prune-tmp-fixture-",
  "org-retro-", "watch-cli-", "gh-wrapper-render-", "gh-calls-", "trace-publish-", "close-rows-full-form-", "removal-log-",
  "review-removal-log-", "dora-resumes-",
  "installed-layout-", "engineer-route-", "triage-route-", "outside-nightly-project-", "outside-nightly-stub-",
  "patch-target-", "patch-verdict-", "patch-vars-", "patch-stage-", "patch-naming-", "control-host-run-",
  "provision-role-", "agreement-", "poll-5xx-", "refusal-owners-step-", "verify-present-agent-org-",
  "urls-input-", "consumer-gate-pin-remote-",
  "corpus-verify-", "auto-arm-cross-repo-",
  "nvda-spec-", "nvda-zip-", "nvda-nospec-",
];

/**
 * The name a fixture directory is RENAMED to before its removal starts. A rename is one atomic call, and what it buys is a STATE:
 * a tree half-removed by a run that was killed, or that spent its budget, no longer looks young (removing its children refreshed its
 * mtime) and no longer carries a fixture name, so the next run finds it by this prefix alone and finishes it, whatever its age.
 */
export const DOOMED_PREFIX = ".prune-tmp-doomed-";

/** A session uuid, as the scratchpad directories spell it. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The review-family prefixes, LONGEST-MATCH FIRST, because the order is load-bearing.
 *
 * `rv2-` is reviewer-2's prefix, so `rv2-1554-corpus.mjs.orig` is pull request 1554 and NOT pull request
 * 2 -- which is what a naive leading-digit read gives, and which would compare the leftovers of a live
 * reviewer against the state of an ancient pull request. `npm-cache-rv2-2184` is the same trap nested one
 * deeper. Every spelling here was read off the host rather than imagined; `prune-tmp.test.ts` pins the
 * ambiguous pair by name.
 */
export const REVIEW_PREFIXES = [
  "npm-cache-rv2-", "npm-cache-", "reviewer-source-", "review-base-", "rv2-", "rv-", "rv",
];

export type Family = { family: "review", pr: number } | { family: "scratchpad", session: string, project: string } | { family: "fixture", prefix: string } | { family: "doomed" } | { family: "aged" } | { family: "unknown" };

/**
 * `absolutePath` relative to `tmpRoot`, or `null` when it is not under it at all.
 * @param absolutePath the path to make relative
 * @param tmpRoot the directory it must be under
 * @returns string | null
 */
export function relativeUnder(absolutePath: string, tmpRoot: string): string | null {
  const root = tmpRoot.endsWith(sep) ? tmpRoot : tmpRoot + sep;
  if (!absolutePath.startsWith(root)) return null;
  const relative = absolutePath.slice(root.length);
  return relative.split("/").includes("..") ? null : relative;
}

/**
 * Whether a name is in the AGED family (A11-348): a direct child of the tmp root that no other family owns and that is not the scratchpad root.
 *
 * `familyOf` stays what it was -- a name from nobody's family is `unknown` -- so the aged family is a SECOND, opt-in reading that
 * {@link classifyEntry} makes only when it is handed the user whose entries it may sweep. It is what the ticket asks of `/tmp`: an entry the agent user
 * owns that nobody has written for a day is gone, whatever its name, because the board's count of `/tmp` includes the reviewers' and the
 * workers' scratch files and logs (`a11-290-accept.*`, `body3.md`, `agr.log`), which no list of prefixes will ever finish naming.
 *
 * THE SCRATCHPAD ROOT IS EXCLUDED, and so is everything below the top level: `claude-1000` is the one entry whose age says nothing (its mtime moves only when a
 * project directory is made, while a session writes ten levels down), and what is in it is the scratchpad family's, which waits for #2166's announced cycle.
 *
 * @param relativePath a path relative to the tmp root, `/`-separated
 */
export function agedFamilyOf(relativePath: string): Family {
  const parts = relativePath.split("/").filter((part) => part !== "");
  if (parts.length !== 1 || SCRATCHPAD_ROOT_NAME.test(parts[0]) || familyOf(parts[0]).family !== "unknown") return { family: "unknown" };
  return { family: "aged" };
}

/**
 * Which family a path BELONGS TO, read from its name alone -- pure, so the test can ask it about a
 * spelling without that spelling existing on any host.
 *
 * A sweep keyed on one spelling misses most of the leak, so every name is classified by family rather than globbed.
 * Only `<root>/<project>/<uuid>` counts, never anything shallower: the project directory is shared by every session that ever ran there, and removing it takes the live ones with it.
 *
 * @param relativePath a path relative to the tmp root, `/`-separated
 */
export function familyOf(relativePath: string): Family {
  const parts = relativePath.split("/").filter((part) => part !== "");
  if (parts[0] === SCRATCHPAD_ROOT) return scratchpadFamily(parts);
  if (parts.length !== 1) return { family: "unknown" };
  if (parts[0].startsWith(DOOMED_PREFIX)) return { family: "doomed" };
  const pr = reviewPullRequest(parts[0]);
  if (pr !== null) return { family: "review", pr };
  const prefix = FIXTURE_PREFIXES.find((candidate) => parts[0].startsWith(candidate) && parts[0].length > candidate.length);
  return prefix === undefined ? { family: "unknown" } : { family: "fixture", prefix };
}

function scratchpadFamily(parts: string[]): Family {
  if (parts.length !== SCRATCHPAD_DEPTH || !UUID.test(parts[2])) return { family: "unknown" };
  return { family: "scratchpad", session: parts[2], project: parts[1] };
}

/**
 * The pull request number a review-family name carries, or `null` when the name is not one.
 * A prefix with no number behind it names no pull request, so nothing can say whether it is finished.
 * @param name the entry's name directly under the tmp root
 * @returns number | null
 */
function reviewPullRequest(name: string): number | null {
  for (const prefix of REVIEW_PREFIXES) {
    const pr = pullRequestAfter(name, prefix);
    if (pr !== null) return pr;
  }
  return null;
}

function pullRequestAfter(name: string, prefix: string): number | null {
  if (!name.startsWith(prefix)) return null;
  const digits = /^\d+/.exec(name.slice(prefix.length));
  return digits === null ? null : Number(digits[0]);
}
