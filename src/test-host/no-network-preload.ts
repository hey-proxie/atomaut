/**
 * The `node --import` entry of a program a test starts for real: it can open no port and make no connection.
 * Node's permission mode refuses both from version 25 on. Version 24, which CI and the hosts run, leaves the network open.
 * Http, https, tls and `fetch` all go through these two methods.
 */
import { Server, Socket } from "node:net";

/** Fails the call, as a refused permission does. */
function refuseNetwork(): never {
  throw new Error("this program was started by a test and may not use the network");
}

Object.assign(Server.prototype, { listen: refuseNetwork });
Object.assign(Socket.prototype, { connect: refuseNetwork });
