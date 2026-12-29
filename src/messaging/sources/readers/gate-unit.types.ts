/** The completion record `work-tick.ts` writes. */
export type CompletionOption = { recordPath: string };

/** The time the work-tick unit last completed a tick. */
export type TickReading = { at: number };

/** Runs a systemd command, and gives its output. */
export type Systemctl = (argv: string[]) => Promise<string>;

/** The options of `readGateUnit`: the unit and how it is read. */
export type GateUnitOptions = { unit: string | undefined; systemctl: Systemctl; recordPath: string; };
