/** The shipper's figures on their way to the collector: the one thing the door passes on. The address is the door's own, and of the request only the body and the headers that describe it go with it. */
import { type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders, request as httpRequest, type ServerResponse } from "node:http";

const PASSED_HEADERS = ["content-type", "content-encoding", "content-length", "x-prometheus-remote-write-version"] as const;
/** Vector's own time for a request. */
const PASS_MS = 60_000;

/** Streams the body of `request` to `url` as it came, and answers `response` with the collector's status. */
export function passOn(url: string, request: IncomingMessage, response: ServerResponse): void {
  const onward = httpRequest(url, { method: "POST", headers: passed(request.headers), agent: false, timeout: PASS_MS }, (answer) => {
    response.writeHead(answer.statusCode ?? 502);
    answer.pipe(response);
  });
  onward.on("timeout", () => onward.destroy(new Error("timed out")));
  onward.on("error", () => {
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
  request.pipe(onward);
}

/** The headers of `headers` that describe the body. */
function passed(headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  return Object.fromEntries(PASSED_HEADERS.flatMap((name) => (headers[name] === undefined ? [] : [[name, headers[name]]])));
}
