import type { QueueView } from "../../api/types.ts";

/** The props of the host alerts: the alerts the queue holds, or undefined from an instance older than the alerts. */
export type HostAlertsProps = Readonly<{ alerts: QueueView["hostAlerts"] | undefined }>;
