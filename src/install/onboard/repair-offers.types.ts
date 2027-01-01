import type { RunnableRepair } from "../../plugins/manifest/doctor.types.ts";

/** A row whose repair onboard runs: it creates something, which is asked first, or it writes a setting onboard would write itself (`Repair.atOnboarding`). */
export type Offer = Readonly<{ name: string; repair: RunnableRepair }>;

/** Whether to create what a repair names. */
export type Consent = (creates: string) => Promise<boolean>;

/** What a repair said when it ran: whether it worked, and the line that says so. */
export type RepairOutcome = { ok: boolean; line: string };

/** Told that the person stopped a question. */
export type Stop = () => void;
