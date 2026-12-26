import type { Placement } from "../../../src/ticket-mode/run-filing/writer-placement.types.ts";
import type { ManualOptions, NewTicketForm, Option } from "./new-ticket-model.types.ts";

/** Takes the fields of the form that changed. */
export type FormChange = (fields: Partial<NewTicketForm>) => void;

/** The props of the placement section: the form being filed, the manual choices, and what takes a change. */
export type PlacementSectionProps = Readonly<{ form: NewTicketForm; options: ManualOptions; onChange: FormChange }>;

/** The props of the Manual fields, which are the placement section's. */
export type ManualFieldsProps = PlacementSectionProps;

/** The props of the optional parent ticket field. */
export type ParentFieldProps = Readonly<{ value: string; onChange: (parent: string) => void }>;

/** The props of a select of the Manual grid. */
export type ChoiceSelectProps = Readonly<{ label: string; value: string; options: readonly Option[]; onChange: (value: string) => void }>;

/** The props of the Auto and Manual toggle. */
export type PlacementToggleProps = Readonly<{ placement: Placement; onChoose: (placement: Placement) => void }>;
