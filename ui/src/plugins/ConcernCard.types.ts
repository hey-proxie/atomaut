import type { ButtonName, CheckRow, Choice, Concern, Plugin } from "./plugins-model.types.ts";
/** A secret a plugin takes: its setting and the command that sets it. */
export type Secret = Plugin["secrets"][number];

/** A secret the page takes through a field: its place and the key a save points at it. */
export type FieldSecret = Secret & Readonly<{ field: NonNullable<Secret["field"]> }>;

/** The props of a concern's card: the concern, whether its body is open, and what toggles it. */
export type ConcernCardProps = Readonly<{ concern: Concern; open: boolean; onToggle: () => void }>;

/** The props of a card's body: the concern whose checks, plugin and settings are drawn. */
export type BodyProps = Readonly<{ concern: Concern }>;

/** The props of the plugin part of a body: the concern and the plugin it acts on, if any. */
export type PluginPartProps = Readonly<{ concern: Concern; target: Plugin | null }>;

/** The props of the settings part of a body: the concern and the plugin it acts on, if any. */
export type SettingsPartProps = Readonly<{ concern: Concern; target: Plugin | null }>;

/** The props of one check of a plugin. */
export type CheckProps = Readonly<{ row: CheckRow }>;

/** The props of a plugin's secrets. */
export type SecretsProps = Readonly<{ concern: Concern; plugin: Plugin }>;

/** The props of one secret's row: whether its field is drawn, and the controls it needs. */
export type SecretRowProps = Readonly<{ concern: Concern; plugin: Plugin; secret: Secret; controls: boolean }>;

/** The props of a secret's write-only field. */
export type SecretFieldProps = Readonly<{ concern: Concern; plugin: Plugin; secret: FieldSecret }>;

/** The props of the form that sets a secret: its value, its state, and what saves it. */
export type SecretFormProps = Readonly<{ plugin: Plugin; secret: FieldSecret; value: string; setValue: (value: string) => void; ready: boolean; save: () => void }>;

/** The props of the active plugin choice of a concern. */
export type ActivePluginProps = Readonly<{ concern: Concern }>;

/** The props of one plugin option of the choice. */
export type PluginOptionProps = Readonly<{ concern: Concern; plugin: Plugin }>;

/** The props of the radio of a plugin option. */
export type PluginRadioProps = Readonly<{ concern: Concern; plugin: Plugin; pick: Choice | null; blocked: boolean }>;

/** The props of the words of a plugin option. */
export type OptionWordsProps = Readonly<{ plugin: Plugin; pick: Choice | null }>;

/** The props of the buttons of the card's plugin. */
export type ActionsProps = Readonly<{ concern: Concern; plugin: Plugin }>;

/** The props of the list of the card's buttons. */
export type ActionListProps = Readonly<{ concern: Concern; plugin: Plugin }>;

/** The props of one button of a plugin's controls. */
export type ActionButtonProps = Readonly<{ concern: Concern; plugin: Plugin; name: ButtonName }>;

/** The props of the reasons a plugin's controls are locked. */
export type ActionLocksProps = Readonly<{ plugin: Plugin; reasons: readonly string[] }>;

/** The props of a card's head: the concern, whether it is open, and what toggles it. */
export type HeadProps = Readonly<{ concern: Concern; open: boolean; onToggle: () => void }>;

/** The props of the plugin a card shows in its head. */
export type WhichPluginProps = Readonly<{ concern: Concern }>;

/** The props of a card's status in its head. */
export type HeadStatusProps = Readonly<{ concern: Concern }>;

/** The props of a package the registry refused: its name, and why and how it was refused. */
export type RefusedPackageProps = Readonly<{ plugin: string; failure: Readonly<{ why: string; fix: string }> }>;

/** The props of the head of a refused package. */
export type RefusedHeadProps = Readonly<{ plugin: string }>;
