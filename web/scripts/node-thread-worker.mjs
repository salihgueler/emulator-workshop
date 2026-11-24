// One pool worker of the full build's threads (src/emulator/threads.ts), in Node, for the
// scripts that run the module outside a browser.
import { parentPort } from "node:worker_threads";
import { runPoolWorker } from "../src/emulator/threads.ts";

parentPort.once("message", (init) => {
  void runPoolWorker(init);
});
