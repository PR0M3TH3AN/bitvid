// Import this before anything else: no connection leaves this machine, and
// `refused` names every address that something tried to reach.
import net from "node:net";
import dns from "node:dns";

globalThis.__BITVID_DISABLE_NETWORK_IMPORTS__ = true;
export const refused = [];

const HERE = new Set(["127.0.0.1", "::1", "localhost"]);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof options === "object" ? options.host || options.path : args[1];
  if (host && !HERE.has(host) && !String(host).startsWith("/")) {
    refused.push(host);
    this.destroy(new Error(`Not from a test: ${host}`));
    return this;
  }
  return connect.apply(this, args);
};
const { lookup } = dns;
dns.lookup = (host, ...rest) => {
  if (HERE.has(host)) return lookup(host, ...rest);
  refused.push(host);
  rest.at(-1)(new Error(`Not from a test: ${host}`));
};
globalThis.fetch = async (address) => {
  refused.push(String(address?.url || address));
  throw new Error("Not from a test");
};
