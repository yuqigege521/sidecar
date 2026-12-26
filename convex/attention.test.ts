import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import { allowsAutonomousSpeech, attentionVersion, parseAttentionDirective } from "./attention";
import schema from "./schema";

const modules = {
  ...import.meta.glob([
    "./**/*.ts", "!./**/*.test.ts", "!./testingAi.ts", "!./ai.ts", "!./voice.ts", "!./web.ts",
    "!./supermemory.ts", "!./tts.ts", "!./proactive.ts", "!./llm.ts", "!./parse.ts", "!./auth.config.ts",
  ]),
  // The scheduled AI is only an admission boundary here, never a fake vision result.
  "./ai.ts": () => import("./testingAi"),
};
const fixture = () => { const t = convexTest(schema, modules); rateLimiterTest.register(t); return t; };
type TestContext = ReturnType<typeof fixture>;
async function account(t: TestContext) {
  const userId = await t.mutation(api.users.login, { deviceId: "quiet-test", nickname: "安静测试" });
  await t.run(async (ctx) => await ctx.db.patch("users", userId, { quietHoursEnabled: false }));
  const sessionId = await t.run(async (ctx) => await ctx.db.insert("sessions", {
    userId, title: "quiet", persona: "friend", status: "live", startedAt: Date.now(),
  }));
  return { userId, sessionId };
}

it("only treats explicit requests as quiet or resume commands", () => {
  for (const text of ["安静点", "安静一点", "你能不能安静一点", "先安静一会", "别说话", "不要打扰我", "别一直打扰我", "少点提示", "少说话", "保持安静", "can you stop talking", "please be quiet"]) {
    expect(parseAttentionDirective(text), text).toBe("quiet");
  }
  for (const text of ["继续陪我", "接着聊天", "继续搭话", "可以主动搭话了", "恢复主动陪聊", "可以说话了", "取消安静模式", "resume talking"]) {
    expect(parseAttentionDirective(text), text).toBe("resume");
  }
  for (const text of ["安静点什么意思", "安静点是什么意思", "我不是让你安静点", "不用安静", "我不需要别说话", "把安静一词发给他", "stop talking about"]) {
    expect(parseAttentionDirective(text), text).toBeNull();
  }
});

it("uses one persisted automatic-speech policy", () => {
  expect(allowsAutonomousSpeech({ quietHoursEnabled: false }, 0)).toBe(true);
  expect(allowsAutonomousSpeech({ attentionMode: "respond_only", quietHoursEnabled: false }, 0)).toBe(false);
  expect(allowsAutonomousSpeech({ proactiveEnabled: false, quietHoursEnabled: false }, 0)).toBe(false);
  expect(attentionVersion(null)).toBe(0);
});

it("persists quiet opt-out and rejects stale autonomous writes", async () => {
  const t = fixture();
  const { userId, sessionId } = await account(t);
  expect((await t.query(api.users.getAttention, { userId })).enabled).toBe(true);
  expect((await t.query(api.users.getAttention, { userId })).mode).toBe("normal");
  expect(await t.mutation(internal.remarks.addAgentRemark, {
    sessionId, kind: "remark", text: "allowed automatic line", autonomous: true,
    expectedAttentionVersion: 0,
  })).not.toBeNull();
  await t.mutation(api.users.setAttention, { userId, mode: "respond_only" });
  expect((await t.query(api.users.getAttention, { userId })).enabled).toBe(false);
  expect((await t.query(api.users.getAttention, { userId })).version).toBe(1);
  expect(await t.mutation(internal.remarks.addAgentRemark, {
    sessionId, kind: "remark", text: "stale queued work", autonomous: true,
    expectedAttentionVersion: 0,
  })).toBeNull();
  expect(await t.mutation(internal.remarks.addAgentRemark, {
    sessionId, kind: "reply", text: "explicit user answer",
  })).not.toBeNull();
  await t.mutation(api.users.setAttention, { userId, mode: "normal" });
  expect((await t.query(api.users.getAttention, { userId })).enabled).toBe(true);
  expect((await t.query(api.users.getAttention, { userId })).version).toBe(2);
});

it("applies spoken quiet and resume directives without an LLM call", async () => {
  const t = fixture();
  const { userId, sessionId } = await account(t);
  await t.action(api.sidecar.ask, { sessionId, text: "安静点", spoken: true });
  expect((await t.query(api.users.getAttention, { userId })).enabled).toBe(false);
  let remarks = await t.run(async (ctx) =>
    await ctx.db.query("remarks").withIndex("by_session", (q) => q.eq("sessionId", sessionId)).take(10),
  );
  expect(remarks.map((row) => row.kind)).toEqual(["user", "control"]);
  await t.action(api.sidecar.ask, { sessionId, text: "继续陪我", spoken: true });
  expect((await t.query(api.users.getAttention, { userId })).enabled).toBe(true);
  remarks = await t.run(async (ctx) =>
    await ctx.db.query("remarks").withIndex("by_session", (q) => q.eq("sessionId", sessionId)).take(10),
  );
  expect(remarks.map((row) => row.kind)).toEqual(["user", "control", "user", "control"]);
});

it("suppresses automatic screenshots but permits an explicit manual look", async () => {
  const t = fixture();
  const { userId, sessionId } = await account(t);
  await t.mutation(api.users.setAttention, { userId, mode: "respond_only" });
  const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["jpeg test"])));
  const silent = await t.action(api.sidecar.look, { sessionId, storageId, auto: true });
  expect(silent.snapshotId).toBeNull();
  expect(silent.suppressed).toBe(true);
  expect(await t.run(async (ctx) => ctx.storage.get(storageId))).toBeNull();
  const manual = await t.action(api.sidecar.look, { sessionId, storageId, auto: false });
  expect(manual.snapshotId).not.toBeNull();
  expect(manual.suppressed).toBeUndefined();
});

// ATTENTION_INTEGRATION_TESTS
