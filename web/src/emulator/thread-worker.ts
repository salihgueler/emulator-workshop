// One pool worker of the full build's threads (threads.ts), in the browser.
import { runPoolWorker, type ThreadInit } from "./threads.ts";

self.onmessage = (event: MessageEvent<ThreadInit>) => {
  void runPoolWorker(event.data);
};
