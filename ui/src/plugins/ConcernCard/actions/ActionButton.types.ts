import type { ButtonName, Concern, Plugin } from "../../plugins-model.types.ts";

/** The props of one button of a plugin's controls. */
export type ActionButtonProps = Readonly<{ concern: Concern; plugin: Plugin; name: ButtonName }>;
