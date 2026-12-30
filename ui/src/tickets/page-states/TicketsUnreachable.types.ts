import type { ReactNode } from "react";

import type { ShellValue } from "../../shell/ShellProvider.types.ts";

/** The props of the Tickets page's unreachable view: the last tickets read, drawn under the alert. */
export type TicketsUnreachableProps = Readonly<{ children: ReactNode }>;

/** The props of the unreachable frame: the connection's name, the backend's sentence, what the shell offers, and the last tickets read. */
export type UnreachableViewProps = Readonly<{ name: string; refusal: NonNullable<ShellValue["unreachable"]>; connections: ShellValue["connections"]; checkNow: ShellValue["checkNow"]; switchConnection: ShellValue["switchConnection"]; children: ReactNode }>;
