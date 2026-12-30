import type { IncomingMessage } from "node:http";

/** What receives the response to a request made through the preload. */
export type ResponseHandler = (response: IncomingMessage) => void;

/** The host and path a request is for. */
export type HostTarget = { hostname: string; path: string };

/** The fields of a request's options that name its host and path, when they are given. */
export type HostFields = { hostname?: string; host?: string; path?: string };

/** The one property of a module that the preload replaces: its `request` function. */
export type RequestHolder = { request: unknown };
