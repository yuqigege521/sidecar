import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const personaValidator = v.union(
  v.literal("friend"),
  v.literal("roast"),
  v.literal("commentator"),
  v.literal("coach"),
);

export const remarkKindValidator = v.union(
  v.literal("greeting"),
  v.literal("remark"),
  v.literal("reply"),
  v.literal("proactive"),
  v.literal("summary"),
  v.literal("control"),
  v.literal("user"),
);

export const memoryKindValidator = v.union(
  v.literal("fact"),
  v.literal("event"),
  v.literal("preference"),
);

export default defineSchema({
  users: defineTable({
    deviceId: v.string(),
    // WorkOS user id (JWT `sub`) once the account signs in through AuthKit.
    workosId: v.optional(v.string()),
    nickname: v.string(),
    proactiveEnabled: v.optional(v.boolean()),
    proactiveCadenceMinutes: v.optional(v.number()),
    lastProactiveAt: v.optional(v.number()),
    // Night-time silence: no unprompted messages inside this local window.
    quietHoursEnabled: v.optional(v.boolean()),
    quietStartHour: v.optional(v.number()),
    quietEndHour: v.optional(v.number()),
    // Browser `new Date().getTimezoneOffset()` (minutes to add to local → UTC).
    tzOffsetMinutes: v.optional(v.number()),
    // Interface language the user picked ("zh" | "en"): replies follow it.
    lang: v.optional(v.string()),
    createdAt: v.number(),
    nextProactiveAt: v.optional(v.number()),
    lastSeenAt: v.number(),
    // A persisted, owner-controlled opt-out shared by every automatic output.
    // Undefined keeps legacy normal behavior; screenshots never change this setting.
    attentionMode: v.optional(v.union(v.literal("normal"), v.literal("respond_only"))),
    // Prevent work queued before the most recent quieting/resume from leaking out.
    attentionVersion: v.optional(v.number()),
    proactiveClaimConsumedAt: v.optional(v.number()),
  })
    .index("by_device", ["deviceId"])
    .index("by_workos", ["workosId"])
    .index("by_next_proactive_at", ["nextProactiveAt"]),

  sessions: defineTable({
    userId: v.optional(v.id("users")),
    title: v.string(),
    persona: personaValidator,
    status: v.union(v.literal("live"), v.literal("ended")),
    // Legacy: older rows carry the id of an @convex-dev/agent thread. The
    // conversation history now lives in `remarks` only; nothing writes this.
    threadId: v.optional(v.string()),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
  })
    .index("by_startedAt", ["startedAt"])
    .index("by_user_startedAt", ["userId", "startedAt"]),

  snapshots: defineTable({
    sessionId: v.id("sessions"),
    storageId: v.id("_storage"),
    takenAt: v.number(),
    note: v.optional(v.string()),
    // Optional adjacent snapshot explicitly chosen from the same rolling buffer.
    previousSnapshotId: v.optional(v.id("snapshots")),
    // For desktop captures: which physical monitor owns the normalized frame?
    displayId: v.optional(v.string()),
    // What the model said the user was doing on screen (“在玩《英雄联盟》”).
    activity: v.optional(v.string()),
  })
    .index("by_session", ["sessionId", "takenAt"])
    .index("by_takenAt", ["takenAt"]),

  remarks: defineTable({
    sessionId: v.id("sessions"),
    role: v.union(v.literal("agent"), v.literal("user")),
    kind: remarkKindValidator,
    text: v.string(),
    // The first input owns this id; a repeated ask cannot schedule a second reply.
    clientRequestId: v.optional(v.string()),
    snapshotId: v.optional(v.id("snapshots")),
    score: v.optional(v.number()),
    tags: v.optional(v.array(v.string())),
    // Normalized rectangle (0..1 of the screenshot) the remark is pointing at.
    focus: v.optional(
      v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() }),
    ),
    // True while a reply is still being generated (its text grows sentence by
    // sentence and the client speaks each new sentence as it lands).
    streaming: v.optional(v.boolean()),
    // How a screen line speaks: a question about the screen, a note, or a hint.
    intent: v.optional(
      v.union(v.literal("ask"), v.literal("note"), v.literal("hint")),
    ),
    createdAt: v.number(),
  })
    .index("by_session", ["sessionId", "createdAt"])
    .index("by_session_request", ["sessionId", "clientRequestId"]),

  memories: defineTable({
    userId: v.id("users"),
    text: v.string(),
    kind: memoryKindValidator,
    source: v.optional(v.string()),
    // Document id in Supermemory so “forget this” can delete the same fact there.
    supermemoryId: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_user", ["userId", "createdAt"]),

  topics: defineTable({
    userId: v.id("users"),
    title: v.string(),
    seed: v.string(),
    sourceUrl: v.optional(v.string()),
    sourceTitle: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("used"),
      v.literal("dismissed"),
    ),
    createdAt: v.number(),
  }).index("by_user_status", ["userId", "status", "createdAt"]),

  // Built frontend files served by the HTTP router at *.convex.site.
  siteFiles: defineTable({
    path: v.string(),
    storageId: v.id("_storage"),
    contentType: v.string(),
  }).index("by_path", ["path"]),

  // Synthesized speech clips (AssemblyAI TTS), cached per voice + text.
  ttsClips: defineTable({
    key: v.string(),
    storageId: v.id("_storage"),
    createdAt: v.number(),
  }).index("by_key", ["key"]),

  // One row per billable call, for the personal center's usage page: LLM
  // tokens (chat / look / proactive / greet / summary), TTS characters,
  // transcription calls and web searches. Purged after 90 days.
  usageEvents: defineTable({
    userId: v.optional(v.id("users")),
    sessionId: v.optional(v.id("sessions")),
    kind: v.string(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    cachedTokens: v.optional(v.number()),
    chars: v.optional(v.number()),
    at: v.number(),
  })
    .index("by_user_at", ["userId", "at"])
    .index("by_at", ["at"]),

  // Durable, resumable deletion requests. Child rows/files are removed in
  // small batches so "erase everything" never quietly stops at 500 rows.
  cleanupJobs: defineTable({
    userId: v.id("users"),
    kind: v.union(v.literal("session"), v.literal("account")),
    pendingSessionIds: v.array(v.id("sessions")),
    stage: v.union(v.literal("sessions"), v.literal("other"), v.literal("done")),
    startedAt: v.number(),
    updatedAt: v.number(),
    attempts: v.number(),
  })
    .index("by_user_created", ["userId", "startedAt"]),

  // Error log for the personal center: client page errors / unhandled
  // rejections and server-side failures (a failed LLM call etc.). 30-day
  // retention.
  errorEvents: defineTable({
    userId: v.optional(v.id("users")),
    sessionId: v.optional(v.id("sessions")),
    source: v.string(),
    where: v.string(),
    message: v.string(),
    at: v.number(),
  })
    .index("by_user_at", ["userId", "at"])
    .index("by_at", ["at"]),
});
