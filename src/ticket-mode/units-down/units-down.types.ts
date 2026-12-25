/** A server a test starts, which the test closes when it is done. */
export type ClosableServer = { close: () => void };

/** The fields a test gives a unit as `systemctl show` prints them, each optional. */
export type ShownFields = Partial<Record<"ActiveState" | "UnitFileState" | "FragmentPath", string>>;

/** A row of the stand-in log store: its host and unit, and its message and time. */
export type LogRow = Readonly<{ host?: string; unit?: string; _msg: string; _time: string }>;
