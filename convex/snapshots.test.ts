import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { expect, test } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";

const modules = import.meta.glob([
  "./**/*.ts",
  "!./**/*.test.ts",
  "!./ai.ts",
  "!./voice.ts",
  "!./web.ts",
  "!./supermemory.ts",
  "!./tts.ts",
  "!./proactive.ts",
  "!./llm.ts",
  "!./parse.ts",
  "!./auth.config.ts",
]);

test("snapshot timeline compresses real activity and preserves its physical display", async () => {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  const userId = await t.mutation(api.users.login, {
    deviceId: "snapshot-timeline-test",
    nickname: "Tester",
  });
  const sessionId = await t.run(async (ctx) => ctx.db.insert("sessions", {
    userId,
    persona: "friend",
    title: "Recent screens",
    startedAt: Date.now(),
    status: "live",
  }));
  const storageId = await t.run(async (ctx) =>
    ctx.storage.store(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" })),
  );
  const first = await t.mutation(internal.snapshots.recordSnapshot, {
    sessionId,
    storageId,
    displayId: "42",
  });
  await t.mutation(internal.snapshots.setSnapshotActivity, {
    snapshotId: first,
    activity: "正在调试保存失败弹窗",
  });
  const next = await t.mutation(internal.snapshots.recordSnapshot, {
    sessionId,
    storageId,
    displayId: "42",
    note: "changed",
  });
  await t.mutation(internal.snapshots.setSnapshotActivity, {
    snapshotId: next,
    activity: "在玩《英雄联盟》",
  });

  expect((await t.run(async (ctx) => ctx.db.get("snapshots", first)))?.displayId).toBe("42");
  const timeline = await t.query(internal.snapshots.sceneTimelineInternal, { sessionId });
  expect(timeline).toContain("正在调试保存失败弹窗");
  expect(timeline).toContain("在玩《英雄联盟》（画面切换）");
  expect(timeline.indexOf("正在调试")).toBeLessThan(timeline.indexOf("在玩"));
});
