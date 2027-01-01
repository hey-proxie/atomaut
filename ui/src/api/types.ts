/**
 * The types the instance API's answers and requests are made of, imported from the server's modules where they live and never copied here.
 * A server change that renames or drops a field the client reads therefore fails `pnpm ui:typecheck`.
 */
import type { restoreBackup, saveEdit } from "../../../src/ticket-mode/settings-view/settings-edit.ts";
export type { People, Ticket } from "../../../src/plugins/contracts/tracker-records.types.ts";
export type { ActionDone as PluginActionDone, ActionRequest as PluginActionRequest } from "../../../src/plugins/management/page-actions.types.ts";
export type { CheckResult } from "../../../src/ticket-mode/after-merge/checks.ts";
export type { CloseRequest } from "../../../src/ticket-mode/after-merge/checks.types.ts";
export type { ParkRequest } from "../../../src/ticket-mode/after-merge/due/park.types.ts";
export type { CheckAnswer } from "../../../src/ticket-mode/after-merge/route.types.ts";
export type { FilingGroupView, FilingsView } from "../../../src/ticket-mode/board-filing/route.types.ts";
export type { RunAction } from "../../../src/ticket-mode/board-view/pull-status-and-notes/run-actions.types.ts";
export type { TimelineEvent } from "../../../src/ticket-mode/board-view/run-view/run-timeline.types.ts";
export type { CiWeeksView, WeekCi } from "../../../src/ticket-mode/ci-spend/ledger.types.ts";
export type { Dollars, OutcomeGroup, OutcomeRunView, OutcomesView, OutcomeWindow, Rate } from "../../../src/ticket-mode/outcomes/rollup.types.ts";
export type { PlannedStep } from "../../../src/ticket-mode/plan-claims/plan-step-sections.types.ts";
export type { PluginsAnswer, SecretDone } from "../../../src/ticket-mode/plugin-settings/plugins-api.types.ts";
export type { FlakesView, FlakyTest } from "../../../src/ticket-mode/pull-reading/flakes.types.ts";
export type { DayView, InterventionsView } from "../../../src/ticket-mode/queue/interventions.types.ts";
export type { RunChoice } from "../../../src/ticket-mode/queue/queue-entries-and-outcomes.ts";
export type { RunEvent, RunEventKind } from "../../../src/ticket-mode/queue/run-log.types.ts";
export type { RunWorker } from "../../../src/ticket-mode/queue/steps/queue-run-detail.types.ts";
export type { AfterMergeCheck, TicketCheck, ViewConnection } from "../../../src/ticket-mode/queue-view/board-view.types.ts";
export type { RetroAnswer } from "../../../src/ticket-mode/retro-figures/figures.types.ts";
export type { Measure, Scorecard, ScorecardFigure, Unit } from "../../../src/ticket-mode/scorecard/scorecard.types.ts";
export type { ChoiceView, ConfigView, PickView, ProjectView, QueueChildrenView, HeldEntryView as QueueEntryView, QueueListEntry, QueueView, RunDetailEntry, SavedChoice, TicketsPageView, TicketView, WritersView } from "../../../src/ticket-mode/server.ts";
export type { Change, EditFile, Preview as SettingsPreview } from "../../../src/ticket-mode/settings-view/settings-edit.types.ts";
export type { View as SettingsView } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
export type { SuggestionView } from "../../../src/ticket-mode/ticket-picking/suggest-model.types.ts";
export type { ConnectionsView } from "../../../src/ticket-mode/ui-server/paired-routes.ts";
/** What a Settings save and a restore answer, as the functions that make them return it. */
export type SettingsSaved = Awaited<ReturnType<typeof saveEdit>>;
export type SettingsRestored = Awaited<ReturnType<typeof restoreBackup>>;
