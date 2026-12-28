// For test files that leave timers or connections behind and have to be ended
// by force. `process.exit(0)` would report a failed test as passed, and without
// a code it does the same: node:test sets the code only when a process ends by
// itself. So tell it that this is the end, and exit with the code it sets.
import { after } from "node:test";

/** Call once, at the top level of the test file. */
export function endWithResult(delayMs = 100) {
  after(() => {
    setTimeout(() => {
      process.emit("beforeExit", process.exitCode ?? 0);
      setTimeout(() => process.exit(), 50);
    }, delayMs);
  });
}
