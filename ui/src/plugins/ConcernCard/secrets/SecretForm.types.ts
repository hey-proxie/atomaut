import type { FieldSecret } from "../../ConcernCard.types.ts";
import type { Plugin } from "../../plugins-model.types.ts";

/** The props of the form that sets a secret: its value, its state, and what saves it. */
export type SecretFormProps = Readonly<{ plugin: Plugin; secret: FieldSecret; value: string; setValue: (value: string) => void; ready: boolean; save: () => void }>;
