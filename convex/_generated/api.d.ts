/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai from "../ai.js";
import type * as attention from "../attention.js";
import type * as authz from "../authz.js";
import type * as cleanup from "../cleanup.js";
import type * as cleanupTasks from "../cleanupTasks.js";
import type * as context from "../context.js";
import type * as conversationGuidance from "../conversationGuidance.js";
import type * as crons from "../crons.js";
import type * as engagement from "../engagement.js";
import type * as errorTrack from "../errorTrack.js";
import type * as errors from "../errors.js";
import type * as framePairs from "../framePairs.js";
import type * as frameTimeline from "../frameTimeline.js";
import type * as http from "../http.js";
import type * as imageContext from "../imageContext.js";
import type * as lang from "../lang.js";
import type * as llm from "../llm.js";
import type * as lookBudget from "../lookBudget.js";
import type * as memories from "../memories.js";
import type * as memorySync from "../memorySync.js";
import type * as memoryText from "../memoryText.js";
import type * as network from "../network.js";
import type * as parse from "../parse.js";
import type * as proactive from "../proactive.js";
import type * as quiet from "../quiet.js";
import type * as rates from "../rates.js";
import type * as remarks from "../remarks.js";
import type * as screenOutcome from "../screenOutcome.js";
import type * as sessions from "../sessions.js";
import type * as sidecar from "../sidecar.js";
import type * as site from "../site.js";
import type * as snapshots from "../snapshots.js";
import type * as supermemory from "../supermemory.js";
import type * as testingAi from "../testingAi.js";
import type * as topics from "../topics.js";
import type * as tts from "../tts.js";
import type * as ttsStore from "../ttsStore.js";
import type * as usage from "../usage.js";
import type * as usageMath from "../usageMath.js";
import type * as usageTrack from "../usageTrack.js";
import type * as users from "../users.js";
import type * as voice from "../voice.js";
import type * as web from "../web.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ai: typeof ai;
  attention: typeof attention;
  authz: typeof authz;
  cleanup: typeof cleanup;
  cleanupTasks: typeof cleanupTasks;
  context: typeof context;
  conversationGuidance: typeof conversationGuidance;
  crons: typeof crons;
  engagement: typeof engagement;
  errorTrack: typeof errorTrack;
  errors: typeof errors;
  framePairs: typeof framePairs;
  frameTimeline: typeof frameTimeline;
  http: typeof http;
  imageContext: typeof imageContext;
  lang: typeof lang;
  llm: typeof llm;
  lookBudget: typeof lookBudget;
  memories: typeof memories;
  memorySync: typeof memorySync;
  memoryText: typeof memoryText;
  network: typeof network;
  parse: typeof parse;
  proactive: typeof proactive;
  quiet: typeof quiet;
  rates: typeof rates;
  remarks: typeof remarks;
  screenOutcome: typeof screenOutcome;
  sessions: typeof sessions;
  sidecar: typeof sidecar;
  site: typeof site;
  snapshots: typeof snapshots;
  supermemory: typeof supermemory;
  testingAi: typeof testingAi;
  topics: typeof topics;
  tts: typeof tts;
  ttsStore: typeof ttsStore;
  usage: typeof usage;
  usageMath: typeof usageMath;
  usageTrack: typeof usageTrack;
  users: typeof users;
  voice: typeof voice;
  web: typeof web;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
