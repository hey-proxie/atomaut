import type { request, RequestOptions } from "node:http";

/** `request` of `node:http` or of `node:https`. */
export type Request = typeof request;

/** `request` as it is called here: with whatever arguments the caller gave. */
export type AnyRequest = (...arguments_: readonly unknown[]) => unknown;

/** A call of `request` taken apart: its address when it opens with one, its options, and its other arguments. */
export type RequestParts = Readonly<{ url: URL | undefined; options: RequestOptions; rest: readonly unknown[] }>;

/** The part of a `node:http` or `node:https` module the offline preload replaces. */
export type Requester = { request: Request; get: Request };
