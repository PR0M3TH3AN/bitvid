import { Buffer } from "../vendor/buffer.bundle.min.js";

const globalScope = typeof globalThis !== "undefined" ? globalThis : window;

if (globalScope && !globalScope.Buffer) {
  globalScope.Buffer = Buffer;
}

if (globalScope && !globalScope.global) {
  globalScope.global = globalScope;
}

if (globalScope && !globalScope.process) {
  globalScope.process = { env: {} };
}

export { Buffer };
