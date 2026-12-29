import type { FieldSecret } from "../../ConcernCard.types.ts";
import type { Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of a secret's write-only field. */
export type SecretFieldProps = Readonly<{ concern: Concern; plugin: Plugin; secret: FieldSecret }>;
