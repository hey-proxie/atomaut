import type { Secret } from "../../ConcernCard.types.ts";
import type { Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of one secret's row: whether its field is drawn, and the controls it needs. */
export type SecretRowProps = Readonly<{ concern: Concern; plugin: Plugin; secret: Secret; controls: boolean }>;
