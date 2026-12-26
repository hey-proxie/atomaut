import type { GhRun } from "../index.types.ts";

/** The emergency option read from the host declaration: whether it is on, who may set the label, and which incident keys block the org. */
export type EmergencyPriorityOption = { enabled: boolean; setters: readonly string[]; incidentKeys: readonly string[]; };

/** The `{ block, error }` pair read from the host declaration's text: the `emergencyPriority` block, or why the text could not be read. */
export type EmergencyBlockReading = { block: unknown; error: string | null; };

/** A labelled row whose `priority:emergency` is not honoured this tick, and why. */
export type EmergencyIgnored = { number: number; actor: string | null; why: "actor" | "no-incident-link" | "no-open-org-blocking-incident"; detail: string; recorded?: boolean; };

/** A labelled row whose `priority:emergency` is honoured this tick. */
export type EmergencyHonoured = { number: number; actor: string; incident: string; reason: string | null; fresh?: boolean; };

/** One labelled row's verdict: honoured, ignored, or expired because its incident closed. */
export type EmergencyVerdict = ({ kind: "honoured" } & EmergencyHonoured) | ({ kind: "ignored" } & EmergencyIgnored) | { kind: "expired"; number: number; incident: string; };

/** The tracker item an incident reference names, as read from the tracker: open or closed, its labels and its body. */
export type IncidentItem = { open: boolean; labels: string[]; body: string; };

/** The inputs of `verdictOfBody`, by name. */
export type VerdictOfBodyInput = { number: number; actor: string; body: string; option: EmergencyPriorityOption; run: GhRun; };

/** The whole of one tick's emergency reading: the rows honoured, ignored, expired and unread. */
export type EmergencyReading = { emergencyRows: Set<number>; honoured: EmergencyHonoured[]; ignored: EmergencyIgnored[]; expired: { number: number; incident: string; }[]; unread: number[]; };
