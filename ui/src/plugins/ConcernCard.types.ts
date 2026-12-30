import type { Concern, Plugin } from "./plugins-model.types.ts";

/** A secret a plugin takes: its setting and the command that sets it. */
export type Secret = Plugin["secrets"][number];

/** A secret the page takes through a field: its place and the key a save points at it. */
export type FieldSecret = Secret & Readonly<{ field: NonNullable<Secret["field"]> }>;

/** The props of a concern's card: the concern, whether its body is open, and what toggles it. */
export type ConcernCardProps = Readonly<{ concern: Concern; open: boolean; onToggle: () => void }>;
