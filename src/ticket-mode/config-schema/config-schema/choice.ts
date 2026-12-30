// @ts-check
/**
 * The settings rows of `choice.json`, in the order `config-schema.ts` lists them: the models and efforts picked on the board.
 */
import type { SchemaEntry } from "../config-schema.types.ts";

const CHOICE = "choice.json" as const;

export const CHOICE_ROWS: readonly SchemaEntry[] = [
  { key: "model", file: CHOICE, group: "Workers", type: "opus, sonnet or haiku", absent: "default", default: "opus",
    explanation: "The model a ticket queued from now on runs on, unless its batch chooses another.", breaks: "A model the board does not offer is not saved; the saved one stands.", edit: { editable: false, why: "the page's own controls change it, through POST /api/choice" } },
  { key: "effort", file: CHOICE, group: "Workers", type: "low, medium, high, xhigh or max", absent: "default", default: "high",
    explanation: "The effort a ticket queued from now on runs with.", breaks: "An effort the board does not offer is not saved.", edit: { editable: false, why: "the page's own controls change it, through POST /api/choice" } },
  { key: "planModel", file: CHOICE, group: "Conventions plugin", type: "opus, sonnet or haiku", absent: "default", default: "opus",
    explanation: "The model a planning run runs on.", breaks: "A model the board does not offer is not saved.", edit: { editable: false, why: "the page's own controls change it, through POST /api/choice" } },
  { key: "planEffort", file: CHOICE, group: "Conventions plugin", type: "low, medium, high, xhigh or max", absent: "default", default: "high",
    explanation: "The effort a planning run runs with.", breaks: "An effort the board does not offer is not saved.", edit: { editable: false, why: "the page's own controls change it, through POST /api/choice" } },
  { key: "writerModel", file: CHOICE, group: "Conventions plugin", type: "opus, sonnet or haiku", absent: "default", default: "the host's tickets.writer.model, else opus",
    explanation: "The model a new-ticket request runs on. Clearing it returns to the host file's.", breaks: "A model the board does not offer is not saved.", edit: { editable: false, why: "the page's own controls change it, through POST /api/choice" } },
  { key: "writerEffort", file: CHOICE, group: "Conventions plugin", type: "low, medium, high, xhigh or max", absent: "default", default: "the host's tickets.writer.effort, else high",
    explanation: "The effort a new-ticket request runs with. Clearing it returns to the host file's.", breaks: "An effort the board does not offer is not saved.", edit: { editable: false, why: "the page's own controls change it, through POST /api/choice" } },
];
