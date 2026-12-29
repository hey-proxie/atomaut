import type { CodeRepository } from "../project/project-config.types.ts";

/**
 * The tool's own repository as `entries` (a declaration's `tracker` or `code` list) declare it under the key `agent-org`, or null when they do not: a project without that entry, or a ticket-only run, whose one
 * entry is blank (HEY-8). A caller does nothing with null, and never puts another project's repository in its place. The list is an argument, so an operation given a declaration reads that one and no other.
 */
export function toolRepositoryIn(entries: readonly CodeRepository[]): string | null {
  const repository = entries.find((entry) => entry.key === "agent-org")?.repo;
  return repository === undefined || repository === "" ? null : repository;
}
