/** The scratch host files and fixture project the two `standalone-candidate` files share. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Labels no project but this fixture would choose. */
export const FIXTURE_LABELS = { backlog: "icebox", lane: "area:", session: "owner:", acceptance: "Proof" };

const scratchDirectories: string[] = [];

export function removeScratch(): void {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
}

/**
 * A host file naming one project `id` at `checkout`, as the real one's `primary` and `projects` do.
 * @param directory the directory the host file is written into
 * @param hostFields the fields written beside `schema`
 */
export function writeHost(directory: string, hostFields: Record<string, unknown>): string {
  const path = join(directory, "host.json");
  writeFileSync(path, JSON.stringify({ schema: 1, ...hostFields }));
  return path;
}

/** a11ign's own declaration, read from `repository`, with the vocabulary words a second project would choose. */
export function fixtureProject(repository: string): string {
  const checkout = join(scratch(), "fixture-project");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  const declaration = JSON.parse(readFileSync(join(repository, ".agent-org/project.json"), "utf8"));
  declaration.vocabulary.labels.backlog = FIXTURE_LABELS.backlog;
  declaration.vocabulary.prefixes.lane = FIXTURE_LABELS.lane;
  declaration.vocabulary.prefixes.session = FIXTURE_LABELS.session;
  declaration.vocabulary.templateFields.acceptance = FIXTURE_LABELS.acceptance;
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(declaration));
  return checkout;
}

/** A scratch directory that `removeScratch` takes away. */
export function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "standalone-candidate-"));
  scratchDirectories.push(directory);
  return directory;
}

/** The labels `repository`'s own declaration chooses. */
export function a11ignLabels(repository: string) {
  const { vocabulary } = JSON.parse(readFileSync(join(repository, ".agent-org/project.json"), "utf8"));
  return {
    backlog: vocabulary.labels.backlog,
    lane: vocabulary.prefixes.lane,
    session: vocabulary.prefixes.session,
    acceptance: vocabulary.templateFields.acceptance,
  };
}
