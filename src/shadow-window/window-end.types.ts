/** The ticks counted, the window's start and the clock, which decide whether the window has ended. */
export type WindowStop = { ticks: number; t0Ms: number; now: Date; };

/** The live directory, the timer unit to end, and how the timer is disabled. */
export type WindowEndSeams = { liveDir: string; timerUnit: string; disableTimer: (unit: string) => void; };
