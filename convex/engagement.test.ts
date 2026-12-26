import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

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

function fixture() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  return t;
}

describe("proactive eligibility and claiming", () => {
  it("reaches due users beyond the old first-100 selection boundary", async () => {
    const t = fixture();
    const ids: string[] = [];
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 150; i++) {
        const id = await ctx.db.insert("users", {
          deviceId: `dev-due-${i}`,
          nickname: `User ${i}`,
          proactiveEnabled: true,
          quietHoursEnabled: false,
          nextProactiveAt: i >= 100 ? now - 1000 : now + 3_600_000,
          createdAt: now - 3_600_000,
          lastSeenAt: now,
        });
        ids.push(id);
      }
    });
    const due = await t.query(internal.engagement.dueUsers, { limit: 4 });
    expect(due.map((user) => user._id)).toEqual(ids.slice(100, 104));
    const claimedAt = Date.now();
    expect(await t.mutation(internal.engagement.claimProactive, { userId: due[0]._id })).toMatchObject({ claimed: true });
    expect((await t.run(async (ctx) => await ctx.db.get("users", due[0]._id)))?.nextProactiveAt)
      .toBeGreaterThanOrEqual(claimedAt + 44 * 60_000);
    expect(await t.mutation(internal.engagement.claimProactive, { userId: due[0]._id })).toMatchObject({ claimed: false });
    const after = await t.query(internal.engagement.dueUsers, { limit: 4 });
    expect(after.map((user) => user._id)).toEqual(ids.slice(101, 105));
  });

  it("initializes the next-due cursor and does not wake a stale user", async () => {
    const t = fixture();
    const userId = await t.mutation(api.users.login, {
      deviceId: "dev-engagement",
      nickname: "测试",
    });
    await t.run(async (ctx) => ctx.db.patch("users", userId, {
      quietHoursEnabled: false,
    }));
    const before = await t.run(async (ctx) => ctx.db.get("users", userId));
    expect(before?.nextProactiveAt).toBeUndefined();
    await t.mutation(api.engagement.heartbeat, { userId });
    expect((await t.run(async (ctx) => ctx.db.get("users", userId)))?.nextProactiveAt).toBeGreaterThan(Date.now());
    const stale = await t.run(async (ctx) =>
      ctx.db.insert("users", {
        deviceId: "dev-stale",
        nickname: "离线",
        proactiveEnabled: true,
        quietHoursEnabled: false,
        nextProactiveAt: Date.now() - 1000,
        createdAt: Date.now() - 60_000,
        lastSeenAt: Date.now() - 10 * 60_000,
      }),
    );
    expect(await t.mutation(internal.engagement.claimProactive, { userId: stale })).toMatchObject({ claimed: false });
    await t.mutation(api.engagement.heartbeat, { userId: stale });
    expect(await t.mutation(internal.engagement.claimProactive, { userId: stale })).toMatchObject({ claimed: true });
    expect(await t.mutation(internal.engagement.claimProactive, { userId: stale, force: true })).toMatchObject({ claimed: false });
  });

  it("keeps an unattended cron silent in an explicit UTC quiet window", async () => {
    const t = fixture();
    const now = Date.now();
    const hour = Math.floor(now / 3_600_000) % 24;
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {
      deviceId: "user-quiet-window",
      nickname: "安静时段",
      proactiveEnabled: true,
      quietHoursEnabled: true,
      quietStartHour: (hour + 23) % 24,
      quietEndHour: (hour + 1) % 24,
      tzOffsetMinutes: 0,
      lastSeenAt: now,
      nextProactiveAt: now - 1000,
      createdAt: now - 100_000,
    }));
    expect(await t.mutation(internal.engagement.claimProactive, { userId })).toMatchObject({ claimed: false });
    const quietUser = await t.run(async (ctx) => ctx.db.get("users", userId));
    expect(quietUser?.lastProactiveAt).toBeUndefined();
    expect(quietUser?.nextProactiveAt).toBeGreaterThan(now);
    // This is an explicit user request, not an unattended cron.
    expect(await t.mutation(internal.engagement.claimProactive, { userId, force: true })).toMatchObject({ claimed: true });
  });

  it("allows an explicit manual request outside proactive hours, but shares its hold", async () => {
    const t = fixture();
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {
      deviceId: "mobile-manual-topic",
      nickname: "手动找话题",
      proactiveEnabled: false,
      lastSeenAt: Date.now() - 20 * 60_000,
      nextProactiveAt: Date.now() + 60 * 60_000,
      createdAt: Date.now() - 30 * 60_000,
    }));
    expect(await t.mutation(internal.engagement.claimProactive, { userId })).toMatchObject({ claimed: false });
    expect(await t.mutation(internal.engagement.claimProactive, { userId, force: true })).toMatchObject({ claimed: true });
    expect(await t.mutation(internal.engagement.claimProactive, { userId, force: true })).toMatchObject({ claimed: false });
  });

  it("admits a first visual, then atomically consumes only its own reservation", async () => {
    const t = fixture();
    const now = Date.now();
    const userId = await t.run(async (ctx) => ctx.db.insert("users", {
      deviceId: "visual-reservation", nickname: "看图", quietHoursEnabled: false,
      proactiveEnabled: true, lastSeenAt: now, createdAt: now - 60_000,
      nextProactiveAt: now + 60 * 60_000,
    }));
    const sessionId = await t.run(async (ctx) => ctx.db.insert("sessions", {
      title: "测试", persona: "friend", status: "live", startedAt: now, userId,
    }));
    const permission = await t.action(api.sidecar.prepareLook, { sessionId });
    expect(permission.allowed).toBe(true);
    if (!permission.reservationAt) throw new Error("missing reservation");
    const reservationAt = permission.reservationAt;
    const consume = () => t.mutation(internal.engagement.claimProactive, {
      userId, expectedVersion: 0, reservationAt,
    });
    expect(await consume()).toMatchObject({ claimed: true });
    expect(await consume()).toMatchObject({ claimed: false });
    expect(await t.action(api.sidecar.prepareLook, { sessionId })).toMatchObject({ allowed: false });
  });
});
