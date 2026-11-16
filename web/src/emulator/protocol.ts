// Messages between the page and the emulator worker.
import type { AwsCliRequest, AwsCliResult } from "./awscli/runtime.ts";
import type { TimedResponse, WireRequest } from "./wire.ts";

export type ToWorker =
  | { type: "load"; url: string }
  | { type: "dispatch"; id: number; request: WireRequest }
  | { type: "reset"; id: number }
  /** Load Pyodide and the AWS CLI from `base` (the site's cli/ folder). */
  | { type: "cli-load"; id: number; base: string }
  | { type: "aws"; id: number; request: AwsCliRequest };

export type FromWorker =
  | { type: "loaded"; bytes: number; downloaded: number; ms: number }
  | { type: "load-failed"; message: string }
  | { type: "dispatched"; id: number; result: TimedResponse }
  | { type: "reset-done"; id: number }
  | { type: "cli-loaded"; id: number; version: string; ms: number }
  | { type: "aws-done"; id: number; result: AwsCliResult }
  | { type: "failed"; id: number; message: string };
