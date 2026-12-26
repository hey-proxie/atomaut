import type { JsonSchema } from "../lib/values/json-schema-check.types.ts";
import type { ItemRef } from "../ticket-port/port.ts";
import type { StateChange, TicketPort } from "../ticket-port/port.types.ts";
import type { BriefQuestion } from "./brief.types.ts";

/** The part of a gate order a class reads: the cause it is woken for and who it was addressed to. `GateOrder` and `shadow-gate`'s `Order` both satisfy it. */
export type DecisionOrder = Readonly<{ causeKey: string; cause?: string; session?: string; subject?: string; discriminator?: string; prompt?: string }>;

/** What a decision turns into, applied by the caller through the ticket port; the class never writes anything itself. */
export type DecisionAction =
  | Readonly<{ type: "post"; item: ItemRef; kind: string; text: string }>
  | Readonly<{ type: "change"; item: ItemRef; change: StateChange }>;

/**
 * A class is a file whose default export is a DecisionClass, so adding one touches no line another class lives on.
 */
export type DecisionClass = Readonly<{
  /** The wake cause this class serves, as `seats.json` names it. */
  cause: string;
  /** The JSON schema the run's answer is checked against (`runDecision`). */
  schema: JsonSchema;
  /** The answers the class permits. */
  allowed: readonly string[];
  /**
   * The question for this order, built from the item as the port reads it.
   * @param order the gate order being served
   * @param port the port the item is read through
   */
  buildQuestion(order: DecisionOrder, port: Pick<TicketPort, "readItem">): BriefQuestion;
  /**
   * The question that picks the model tier for this order; a class without one runs at the caller's default tier.
   * @param order the gate order being served
   * @param port the port the item is read through
   */
  tierQuestion?(order: DecisionOrder, port: Pick<TicketPort, "readItem">): BriefQuestion;
  /**
   * What a schema-checked answer asks to be done. An answer outside `allowed` is the class's to turn into no action.
   * @param answer the answer, checked against the schema
   * @param order the gate order being served
   */
  actionsFor(answer: unknown, order: DecisionOrder): readonly DecisionAction[];
}>;

/** The registry of the classes: each by its cause, and the file each came from */
export type Registry = { classes: Map<string, DecisionClass>; fileOf: Map<string, string> };

/** The error code a file-system read failure carries, when it has one */
export type ReadErrorCode = { code?: string };

/** What importing a class file gave: its exported value, whatever it is */
export type ImportedClass = { exported: unknown };

/** The default export of an imported module, when it has one */
export type ModuleDefault = { default?: unknown };
