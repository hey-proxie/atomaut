// @ts-check
/**
 * Pairing a browser with the started board and writing the PNG of the route.
 */
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { CaptureDependencies, CaptureRequest, DirectoryTest, SessionCookie, StartedBoard } from "../capture-command.types.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import { pairingCode } from "../remote-access/pair-command.ts";
import { readTicketSettings } from "../settings/host-file-reading.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { captureName, CaptureRefusalError, READY_SELECTOR, routeAddress } from "../ui-server/capture.ts";

/** Whether `path` is an existing folder. */
const isExistingDirectory = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/**
 * Pairs a browser with the started board, opens the route at the size, and writes the PNG. @returns the file written.
 * @param started the throwaway host file the board was started from, and the port the board's UI answers on
 * @param request the route and the size to show, and where the PNG goes
 * @param dependencies the things the capture asks and writes
 */
export async function pairAndShoot(started: StartedBoard, request: CaptureRequest, dependencies: CaptureDependencies): Promise<string> {
  const { hostPath, uiPort } = started;
  const settings = readTicketSettings({ [HOST_FILE_ENV]: hostPath }, undefined, dirname(hostPath));
  const cookie = await pairedCookie(settings, dependencies);
  const path = resolve(captureFile(request.out, captureName(request.route, request.size), isExistingDirectory));
  mkdirSync(resolve(path, ".."), { recursive: true });
  await dependencies.shoot({ url: routeAddress(uiPort, request.route), origin: `http://127.0.0.1:${uiPort}`, cookie, size: request.size, ready: READY_SELECTOR, path });
  return path;
}

/**
 * The file a capture is written to: `out` itself when it names a file, else a file named `name` inside it. A folder is one that exists or whose name ends
 * in `/`, so a folder that is yet to be made is named with its slash. PURE over `isDirectory`.
 */
export function captureFile(out: string, name: string, isDirectory: DirectoryTest): string {
  return out.endsWith("/") || isDirectory(out) ? join(out, name) : out;
}

/**
 * The `ticket_session` cookie a paired browser carries, got by trading a fresh pairing code at `POST /pair`. REFUSES when the board does not pair.
 * @param settings the throwaway board's settings, with the port it pairs on
 * @param dependencies the request function and the other things the capture uses
 */
async function pairedCookie(settings: TicketSettings, dependencies: CaptureDependencies): Promise<SessionCookie> {
  const { code } = await pairingCode(settings, dependencies.request);
  const response = await dependencies.request(`http://127.0.0.1:${settings.uiPort}/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
  const match = response.headers.getSetCookie().map((line) => /^(ticket_session)=([^;]+)/.exec(line)).find((found) => found !== null);
  if (match === undefined || match === null || !response.ok) throw new CaptureRefusalError(`the throwaway board did not pair (${response.status})`);
  return { name: match[1], value: match[2] };
}
