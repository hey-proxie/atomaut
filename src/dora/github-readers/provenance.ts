/** The commit a package version's provenance attestation says it was built from. */
import { isShaped, onlyShapedItems } from "../../lib/shaped.ts";
import type { Attestation, Attestations, ProvenanceStatement, ResolvedDependency } from "../github-readers.types.ts";
import { attempt, READ_TIMEOUT_SECONDS, run } from "../read-budget.ts";
import { SHA_LENGTH } from "./commit-lookups.ts";

/** The attestation predicate that names the build's source; the registry also serves a `publish` attestation beside it, which names no commit. */
const PROVENANCE_PREDICATE = "https://slsa.dev/provenance/v1";

/**
 * @param npmPackage the package name
 * @param version the version whose attestation is read
 * @returns `null` when the attestation cannot be read or names no commit
 */
export function attestedCommit(npmPackage: string, version: string): string | null {
  const url = `https://registry.npmjs.org/-/npm/v1/attestations/${npmPackage.replace("/", "%2f")}@${version}`;
  return attempt(() => commitFromAttestations(attestationDocument(url)));
}

/** @param url the registry's attestations address @returns the document it answers with */
const attestationDocument = (url: string): unknown => JSON.parse(run("curl", ["-sSf", "--max-time", String(READ_TIMEOUT_SECONDS), "-H", "Accept: application/json", url]));

/**
 * The commit a version's provenance attestation says it was built from. Reads only the `slsa.dev/provenance/v1` statement and only a 40-character
 * `gitCommit`, so a malformed or absent one is `null` (unplaced, i.e. `unknown`), never a guess.
 * @param document the registry's `attestations` document for one version @returns {string | null}
 */
export function commitFromAttestations(document: unknown): string | null {
  const payload = provenancePayload(document);
  if (typeof payload !== "string") return null;
  const statement: unknown = attempt(() => JSON.parse(Buffer.from(payload, "base64").toString("utf8")));
  const commit = dependenciesOf(statement).find((dependency) => dependency.digest?.gitCommit)?.digest?.gitCommit;
  return isGitCommitSha(commit) ? commit : null;
}

function provenancePayload(document: unknown): unknown {
  const attestations = isShaped<Attestations>(document) ? document.attestations : undefined;
  const provenance = Array.isArray(attestations) ? onlyShapedItems<Attestation>(attestations).find((a) => a.predicateType === PROVENANCE_PREDICATE) : undefined;
  return provenance?.bundle?.dsseEnvelope?.payload;
}

function dependenciesOf(statement: unknown): ResolvedDependency[] {
  const resolved = isShaped<ProvenanceStatement>(statement) ? statement.predicate?.buildDefinition?.resolvedDependencies : undefined;
  return Array.isArray(resolved) ? onlyShapedItems<ResolvedDependency>(resolved) : [];
}

/**
 * Whether a string is a full lowercase git commit SHA, the shape a provenance `gitCommit` must have to be trusted as a placement.
 * @param commit the candidate string read from the statement
 */
function isGitCommitSha(commit: unknown): commit is string {
  return typeof commit === "string" && commit.length === SHA_LENGTH && /^[0-9a-f]+$/.test(commit);
}
