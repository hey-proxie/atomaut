/** How a panel draws the line of a query: solid when `fill` is left out. */
export type LineStyle = Readonly<{ fill?: string }>;

/** What a panel changes for the queries its matcher names, such as the query whose `refId` is `options`. */
export type PanelOverride = Readonly<{ matcher: { id: string; options: string }; properties: readonly { id: string; value: unknown }[] }>;

/** A panel of the dashboard, with its place, its queries, its no-value text and its value mappings. */
export type Panel = Readonly<{ type: string; title: string; gridPos: { x: number; y: number; w: number; h: number }; targets?: readonly { refId?: string; expr: string }[]; fieldConfig?: { overrides?: readonly PanelOverride[]; defaults: { custom?: { stacking?: { mode: string } }; noValue?: string; mappings?: readonly { options: Record<string, { text: string }> }[] } } }>;

/** The part of the dashboard file the test reads: its uid, title and panels. */
export type DashboardFile = { uid: string; title: string; panels: Panel[]; annotations?: { list: readonly { expr: string }[] }; links?: readonly { title: string; url: string }[] };

/** The settings Vector's host source is given: the collectors, the disk and the filesystem to leave out or keep. */
export type HostSource = Readonly<{ collectors: string[]; disk?: { devices: { excludes: string[] } }; filesystem: { devices?: { includes: string[] }; mountpoints: { includes?: string[]; excludes?: string[] } } }>;

/** The part of the rendered Vector configuration the test reads: its sources, transforms and sinks. */
export type VectorConfigFile = { sources: { host: HostSource; root_drive: HostSource }; transforms: Record<string, { metrics?: { namespace: string; name: string }[] }>; sinks: { metrics: { inputs: string[] } } };
