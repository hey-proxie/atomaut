/**
 * The Acceptance refusal for a `lab:fetch` artifact read at the lab's own path rather than the path the fetch writes, and the mapping it is checked against.
 */
import { readFileSync } from "node:fs";

import { commandPathTokens } from "./acceptance-path-tokens.ts";
import type { LabFetchArtifact, LabFetchDependencies, LabFetchInvocation, LabFetchPathHit } from "./lab-fetch-path-checks.types.ts";
import { extractAcceptanceSection } from "./pr-body-section-reading.ts";

/** The one file that states where every fetchable artifact lives on the lab -- #1973, `labFetchArtifacts`. */
const LAB_FETCH_PLAYBOOK = "packages/control/ansible/lab-fetch.yml";

/**
 * The refusal `row-file` prints, or `null`. NAMES THE PATH MEANT, because that is the whole remedy: there
 * is exactly one right answer here, unlike the two-armed rule above, and a refusal that made the filer go
 * and read an Ansible playbook to find it would be followable only in principle (#741).
 * @param body the row body whose Acceptance commands are read
 * @param tool the CLI to name in the refusal
 * @param [dependencies] the rule's seams: the playbook the fetch's paths are checked against
 * @param dependencies.playbook the playbook text, so the rule can be checked without the file
 */
export function labFetchPathReason(body: string, tool: string, dependencies: LabFetchDependencies = {}): string | null {
  const hits = labFetchPathHits(body, dependencies);
  if (hits.length === 0) return null;
  const named = hits.map(({ labPath, localPath, artifact }) =>
    `\`${labPath}\` (where \`${artifact}\` lives ON THE LAB) should be \`${localPath}\``).join("; ");
  return labFetchPathMessage(tool, hits.length, named);
}

function labFetchPathMessage(tool: string, count: number, named: string): string {
  return `${tool}: REFUSING -- the Acceptance fetches ${count === 1 ? "an artifact" : "artifacts"} `
    + `with \`lab:fetch\` and then reads the LAB's path for ${count === 1 ? "it" : "them"}, not the `
    + `path the fetch writes here: ${named}. \`lab-fetch.yml\`'s own "Name it after what it actually is" `
    + "task renames every artifact to `runs/fetched/<out>.<artifact><ext>` so two candidates cannot "
    + "overwrite each other. This matters because of the DIRECTION OF THE ERROR: `jq -e` exits 1 on a "
    + "false predicate and 2 on a missing file, and a shell `&&` chain cannot tell them apart -- so a run "
    + "whose data genuinely failed its bound and this typo both read as \"the Acceptance did not pass\", "
    + "and only one of them is your code. Use the path named above.";
}

/**
 * EVERY ACCEPTANCE READ THAT NAMES THE LAB'S PATH FOR AN ARTIFACT THE SAME ACCEPTANCE FETCHES -- #1973.
 *
 * `jq -e` exits 1 on a FALSE predicate and 2 on a MISSING FILE, and a shell `&&` chain cannot tell them
 * apart. So a row whose data genuinely failed its bound and a row that read the wrong path both surface as
 * "the Acceptance did not pass", and only the second is an apparatus fault. #1929 had exactly that: it
 * fetched `artifact=acceptance-report` and then read `runs/model-candidate/acceptance-report.json`, which
 * is where that file lives ON THE LAB -- locally the fetch had written
 * `runs/fetched/candidate.acceptance-report.json`, and the `jq` never evaluated its own predicate.
 *
 * NARROW ON PURPOSE, and each condition is load-bearing rather than defensive:
 *
 *   the SAME Acceptance must fetch it   a row may legitimately read a lab path in a command that runs ON
 *                                       the lab. The defect is only ever the pairing.
 *   the path must EQUAL the mapping     a pure string comparison against a checked-in file, which is what
 *                                       makes this answerable with no corpus and no lab. A path that
 *                                       merely looks lab-ish is not refused.
 *   EVERY command is scanned,          including the fetch's own. Skipping it was written first and
 *   including the fetch's own          MUTATION TESTING KILLED NOTHING: `-e artifact=<name>` names a NAME,
 *                                      never a path, so the fetch line already cannot be its own offender
 *                                      -- and the skip silently LOST the `fetch && read` one-liner, which
 *                                      is a shape this repo's Acceptance sections use routinely.
 *
 * WHAT IT THEREFORE DOES NOT CATCH: a read of some OTHER artifact's lab path, and a read whose path sits
 * inside a quoted argument `acceptancePathToken` cannot isolate. Both are silent misses, not wrong answers.
 *
 * @param body a row body
 * @param [dependencies] the rule's seams: the playbook the fetch's paths are checked against
 * @param dependencies.playbook the playbook text, so the rule can be checked without the file
 */
export function labFetchPathHits(body: string, dependencies: LabFetchDependencies = {}): LabFetchPathHit[] {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands") return [];
  const fetches = labFetchesIn(section.commands);
  if (fetches.length === 0) return [];
  const artifacts = labFetchArtifacts(dependencies.playbook ?? readFileSync(LAB_FETCH_PLAYBOOK, "utf8"));
  return fetches.filter(({ artifact }) => artifacts[artifact])
    .flatMap((fetch) => fetchedPathHits(fetch, artifacts[fetch.artifact], section.commands));
}

function fetchedPathHits({ artifact, out }: LabFetchArtifact, declaredPath: string, commands: string[]): LabFetchPathHit[] {
  const pattern = labPathPattern(declaredPath);
  return commands.flatMap((command) => commandPathTokens(command).filter((token) => pattern.test(token))
    .map((path) => ({ artifact, labPath: path, localPath: labFetchLocalPath(artifact, out, declaredPath), command })));
}

/**
 * THE FETCH MAPPING, WHICH IS THE WHOLE REASON #1973 IS CHECKABLE AT FILING TIME.
 *
 * `lab-fetch.yml` DECLARES, as data, where each artifact lives ON THE LAB -- and its own
 * "Name it after what it actually is" task writes the copy somewhere else entirely. Both halves are in a
 * checked-in file, so a row that names the lab side can be caught with a string comparison, no corpus and
 * no lab. See `labFetchLocalPath` for the destination half.
 *
 * READ WITHOUT A YAML PARSER, DELIBERATELY. `@a11ign/agent-org` declares no dependencies at all and
 * imports nothing outside the workspace; `yaml` is a dependency of `lab`, `cli` and `worker-fleet`, and
 * reaching it from here would work only by hoisting -- an undeclared dependency that resolves until the
 * day the tree is installed differently. The block is a flat map of `name: "path"` at one indent, so this
 * reads exactly that and nothing else: no anchors, no nesting, no multi-line scalars.
 *
 * A HAND PARSER IS ONLY SAFE BECAUSE SOMETHING COMPARES IT TO THE REAL ONE. `packages/lab` HAS `yaml`, so
 * `acceptance-check-at-filing.test.ts` parses the same file both ways and asserts the two maps are equal
 * -- which is what makes this a reading of the playbook rather than a second statement of it. If that
 * test fails, this function is wrong and the playbook is right.
 *
 * @param playbook the text of `lab-fetch.yml`
 * @returns artifact name -> its path on the lab, values unquoted
 */
export function labFetchArtifacts(playbook: string): Record<string, string> {
  const lines = playbook.split("\n");
  const start = lines.findIndex((line) => /^\s*lab_artifacts:\s*$/.test(line));
  if (start === -1) {
    throw missingArtifactsMapError();
  }
  const entries = artifactEntriesAfter(lines, start);
  return Object.fromEntries(entries.map((entry) => [entry[1], entry[2].replace(/^(['"])(.*)\1$/, "$2")]));
}

function missingArtifactsMapError(): Error {
  return new Error("acceptance-commands: `lab-fetch.yml` has no `lab_artifacts:` map -- its shape "
    + "changed. Refusing to report an empty mapping, which would silently pass every row this check "
    + "exists to refuse.");
}

function artifactEntriesAfter(lines: string[], start: number): RegExpExecArray[] {
  const headerIndent = indentWidth(lines[start]);
  const below = lines.slice(start + 1).filter((line) => !/^\s*(#.*)?$/.test(line));
  const outdented = below.findIndex((line) => indentWidth(line) <= headerIndent);
  return below.slice(0, outdented === -1 ? below.length : outdented)
    .map((line) => /^\s*([A-Za-z0-9_-]+):\s*(.+?)\s*$/.exec(line)).filter((entry) => entry !== null);
}

function indentWidth(line: string): number {
  return (/^\s*/.exec(line) as RegExpMatchArray)[0].length;
}

/**
 * `lab-fetch.yml`'s own `{{ ... }}` parameters and `*` globs, as a pattern a concrete path matches.
 * It splits on the placeholders rather than substituting a sentinel through them, because a sentinel would have to be a
 * control character, which a regex literal may not carry.
 *
 * @param labPath the lab path as `lab-fetch.yml` writes it, with its placeholders and globs
 */
function labPathPattern(labPath: string): RegExp {
  const escaped = labPath.split(/\{\{[^}]*\}\}|\*/)
    .map((literal: string) => RegExp.escape(literal))
    .join("[A-Za-z0-9._+-]+");
  return new RegExp(`^${escaped}$`);
}

/**
 * Where `lab:fetch` actually writes, from the playbook's own "Name it after what it actually is" task:
 * `runs/fetched/<out>.<artifact><extension of the source>`.
 *
 * The extension comes from the LAB path for the reason that task states -- every artifact was JSON until
 * `promoted-weights` (safetensors) and `promoted-changeset` (markdown), and a hardcoded `.json` here would
 * name a file after a format it is not. A globbed source keeps the extension after its last dot.
 *
 * @param artifact the artifact name given by `-e artifact=`
 * @param out the `-e out=` name, or the default
 * @param labPath the artifact's path on the lab
 */
function labFetchLocalPath(artifact: string, out: string, labPath: string): string {
  const extension = /(\.[A-Za-z0-9]+)$/.exec(labPath)?.[1] ?? ".json";
  return `runs/fetched/${out}.${artifact}${extension}`;
}

/**
 * Every `-e artifact=<name>` a `lab:fetch` invocation carries, with that same command's `-e out=`.
 *
 * @param commands the command lines to read
 */
function labFetchesIn(commands: string[]): LabFetchInvocation[] {
  const fetches: LabFetchInvocation[] = [];
  const invocations = commands.filter((candidate) => /\blab:fetch\b/.test(candidate));
  for (const command of invocations) {
    const out = /-e\s+out=([A-Za-z0-9._-]+)/.exec(command)?.[1] ?? "candidate";
    for (const [, artifact] of command.matchAll(/-e\s+artifact=([A-Za-z0-9._-]+)/g)) {
      fetches.push({ artifact, out, command });
    }
  }
  return fetches;
}
