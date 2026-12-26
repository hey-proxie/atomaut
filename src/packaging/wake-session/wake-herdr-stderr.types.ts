/** The options of one probe: the folder it runs in, its mode, the body it is given, and the driver script that runs it. */

/** What a probe printed, the status its run ended with, and what reached stderr while it ran. */
export type Probe = { status: number | null; stdout: string; stderr: string };

/** The probe of that name. */
export type Probes = (name: string) => Probe;
