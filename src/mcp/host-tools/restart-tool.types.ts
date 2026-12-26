import type { ServiceName, ServiceState } from "../../install/service.ts";
import type { BoardClient } from "../board/board-client.types.ts";

/** The board's services as this tool restarts them: `instance` and `ui`. */
export type BoardService = Extract<ServiceName, "instance" | "ui">;

/** How this tool reaches the host's services: restart one (THROWS the service manager's sentence), and read whether one runs. */
export type ServiceControl = Readonly<{ restart: (name: BoardService) => void; state: (name: BoardService) => ServiceState }>;

/** What `restart_board` needs: the board, the host's services, a wait and the clock. */
export type RestartDependencies = Readonly<{ board: BoardClient; services: ServiceControl; sleep: (ms: number) => Promise<void>; now: () => number }>;

/** The service control a test records restarts on: the services it restarted, in order. */
export type RecordingServices = ServiceControl & { restarted: string[] };
