/** How far the service got: `not-done`, the step was refused or failed; `out-of-reach`, the service started on loopback and runs, and only its entry on the network was refused. */
export type ServiceRefusalKind = "not-done" | "out-of-reach";
