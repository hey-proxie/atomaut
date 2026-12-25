import type { HostMigration } from "./host-format.types.ts";

/** What the previous release and this one describe of `host.json`, and this one's migrations. */
export type ReleaseFacts = Readonly<{
  previous: string;
  previousKeys: readonly string[];
  currentKeys: readonly string[];
  migrations: readonly Pick<HostMigration, "to" | "readableFrom" | "removes">[];
}>;
