/** A capture's width and height in CSS pixels, both whole and at least 1. */
export type Size = Readonly<{ width: number; height: number }>;

/** What a capture host needs: its checkout, state directory, binaries, ports and key path. */
export type CaptureHostOptions = { checkout: string; stateDir: string; binDir: string; port: number; uiPort: number; keyPath: string };

/** The ports and key path a host is started with. */
export type HostPorts = { port: number; uiPort: number; keyPath: string };
