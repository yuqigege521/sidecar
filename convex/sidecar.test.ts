/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { LOOK_BUDGET_PER_HOUR } from "./lookBudget";
import type { Id } from "./_generated/dataModel";

// Only the modules that don't need Node.js runtime APIs are loaded; the
// "use node" action files (ai, voice, web, supermemory, tts, proactive) call
// external services and are exercised by the end-to-end checks instead.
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

// The rate limiter is a Convex component; every test needs it registered so
// mutations/actions that call `rateLimit(...)` can reach it.
function makeT() {
  const t = convexTest(schema, modules);
  rateLimiterTest.register(t);
  return t;
}
async function makeUser(t: ReturnType<typeof convexTest>, device: string, nickname: string) {
  return await t.mutation(api.users.login, { deviceId: device, nickname });
}

async function makeSession(
  t: ReturnType<typeof convexTest>,
  userId: Id<"users"> | undefined,
  status: "live" | "ended" = "live",
) {
  return await t.run(async (ctx) =>
    ctx.db.insert("sessions", {
      title: "测试会话",
      persona: "friend",
      status,
      threadId: `thread-${Math.random().toString(36).slice(2)}`,
      startedAt: Date.now(),
      ...(userId ? { userId } : {}),
    }),
  );
}

async function drainAllCleanups(t: ReturnType<typeof convexTest>) {
  const ids = await t.run(async (ctx) =>
    (await ctx.db.query("cleanupJobs").collect()).map((job) => job._id),
  );
  for (const jobId of ids) {
    for (let i = 0; i < 80; i++) {
      const job = await t.query(internal.cleanupTasks.cleanupProgress, { jobId });
      if (job?.stage === "done") break;
      await t.mutation(internal.cleanupTasks.processCleanup, { jobId });
    }
  }
}

describe("users", () => {
  it("loginWithWorkos creates one user per WorkOS identity and is idempotent", async () => {
    const t = makeT();
    const alice = t.withIdentity({
      subject: "user_01ALICE",
      name: "Alice Wang",
      email: "alice@example.com",
    });
    const first = await alice.mutation(api.users.loginWithWorkos, {});
    const second = await alice.mutation(api.users.loginWithWorkos, {});
    expect(second).toBe(first);
    const me = await alice.query(api.users.me, {});
    expect(me?.nickname).toBe("Alice Wang");
    expect(me?.workosId).toBe("user_01ALICE");
    expect(me?.proactiveEnabled).toBe(true);
    // Another identity gets its own user row.
    const bob = t.withIdentity({ subject: "user_01BOB", email: "bob@example.com" });
    const bobId = await bob.mutation(api.users.loginWithWorkos, {});
    expect(bobId).not.toBe(first);
    expect((await bob.query(api.users.me, {}))?.nickname).toBe("bob");
  });

  it("loginWithWorkos requires a signed-in identity and respects a nickname", async () => {
    const t = makeT();
    await expect(t.mutation(api.users.loginWithWorkos, {})).rejects.toThrow(/请先登录/);
    expect(await t.query(api.users.me, {})).toBeNull();
    const alice = t.withIdentity({ subject: "user_01ALICE", name: "Alice" });
    await alice.mutation(api.users.loginWithWorkos, { nickname: "阿泽" });
    expect((await alice.query(api.users.me, {}))?.nickname).toBe("阿泽");
  });

  it("login is idempotent per device and updates the nickname", async () => {
    const t = makeT();
    const first = await makeUser(t, "dev-a", "阿泽");
    const again = await makeUser(t, "dev-a", "泽泽");
    expect(again).toBe(first);
    const user = await t.query(api.users.getByDevice, { deviceId: "dev-a" });
    expect(user?.nickname).toBe("泽泽");
    expect(user?.proactiveEnabled).toBe(true);
    expect(user?.proactiveCadenceMinutes).toBe(45);
  });

  it("uses an initial default language without overwriting existing choices", async () => {
    const t = makeT();
    const userId = await t.mutation(api.users.login, {
      deviceId: "locale-new", nickname: "测试", lang: "en",
    });
    await t.mutation(api.users.login, { deviceId: "locale-new", nickname: "测试", lang: "zh" });
    expect((await t.query(api.users.getByDevice, { deviceId: "locale-new" }))?.lang).toBe("en");
    await t.mutation(api.users.setLang, { userId, lang: "zh" });
    expect((await t.query(api.users.getByDevice, { deviceId: "locale-new" }))?.lang).toBe("zh");
    const actor = t.withIdentity({ subject: "locale-workos", name: "Locale Tester" });
    await actor.mutation(api.users.loginWithWorkos, { lang: "en" });
    expect((await actor.query(api.users.me, {}))?.lang).toBe("en");
    await actor.mutation(api.users.loginWithWorkos, { lang: "zh" });
    expect((await actor.query(api.users.me, {}))?.lang).toBe("en");
    const legacy = await t.run(async (ctx) => await ctx.db.insert("users", {
      deviceId: "locale-legacy", nickname: "旧账号", proactiveEnabled: true,
      proactiveCadenceMinutes: 45, createdAt: Date.now(), lastSeenAt: Date.now(),
    }));
    await t.mutation(api.users.login, { deviceId: "locale-legacy", nickname: "旧账号", lang: "zh" });
    expect((await t.run(async (ctx) => await ctx.db.get("users", legacy)))?.lang).toBe("zh");
  });

  it("login creates separate users for separate devices and defaults blank names", async () => {
    const t = makeT();
    const a = await makeUser(t, "dev-a", "A");
    const b = await makeUser(t, "dev-b", "   ");
    expect(a).not.toBe(b);
    const userB = await t.query(api.users.getByDevice, { deviceId: "dev-b" });
    expect(userB?.nickname).toBe("朋友");
  });

  it("login rejects an empty device id", async () => {
    const t = makeT();
    await expect(
      t.mutation(api.users.login, { deviceId: "  ", nickname: "x" }),
    ).rejects.toThrow(/设备标识/);
  });

  it("setProactive toggles and clamps the cadence to 5..240 minutes", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "阿泽");
    await t.mutation(api.users.setProactive, {
      userId,
      enabled: false,
      cadenceMinutes: 1,
    });
    let user = await t.query(api.users.getByDevice, { deviceId: "dev-a" });
    expect(user?.proactiveEnabled).toBe(false);
    expect(user?.proactiveCadenceMinutes).toBe(5);

    await t.mutation(api.users.setProactive, {
      userId,
      enabled: true,
      cadenceMinutes: 9999,
    });
    user = await t.query(api.users.getByDevice, { deviceId: "dev-a" });
    expect(user?.proactiveEnabled).toBe(true);
    expect(user?.proactiveCadenceMinutes).toBe(240);
  });

  it("WorkOS claim upgrades the placeholder nickname once a real name is known", async () => {
    const t = makeT();
    // No name/email claims on the token: the row is created with the placeholder.
    const bare = t.withIdentity({ subject: "user_NONAME" });
    await bare.mutation(api.users.loginWithWorkos, {});
    expect((await bare.query(api.users.me, {}))?.nickname).toBe("朋友");

    // The client then passes the AuthKit profile name (e.g. “Rui Lin”).
    await bare.mutation(api.users.loginWithWorkos, { nickname: "Rui Lin" });
    expect((await bare.query(api.users.me, {}))?.nickname).toBe("Rui Lin");

    // A token that does carry a name upgrades a stale placeholder on its own.
    const named = t.withIdentity({ subject: "user_NAMED", name: "Alice Wang" });
    await named.mutation(api.users.loginWithWorkos, { nickname: "朋友" });
    expect((await named.query(api.users.me, {}))?.nickname).toBe("朋友");
    await named.mutation(api.users.loginWithWorkos, {});
    expect((await named.query(api.users.me, {}))?.nickname).toBe("Alice Wang");
  });

  it("setNickname renames the caller's own account only and rejects blank names", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_RENAME_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const bob = t.withIdentity({ subject: "user_RENAME_B", name: "Bob" });
    await bob.mutation(api.users.loginWithWorkos, {});

    await alice.mutation(api.users.setNickname, { userId: aliceId, nickname: "  阿泽  " });
    expect((await alice.query(api.users.me, {}))?.nickname).toBe("阿泽");
    await alice.mutation(api.users.setNickname, {
      userId: aliceId,
      nickname: "长".repeat(40),
    });
    expect((await alice.query(api.users.me, {}))?.nickname).toHaveLength(24);
    await expect(
      alice.mutation(api.users.setNickname, { userId: aliceId, nickname: "   " }),
    ).rejects.toThrow(/称呼/);
    await expect(
      bob.mutation(api.users.setNickname, { userId: aliceId, nickname: "Hacked" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.users.setNickname, { userId: aliceId, nickname: "Anon" }),
    ).rejects.toThrow();

    // Device-mode users (no WorkOS identity) can rename themselves too.
    const deviceId = await makeUser(t, "dev-nick", "朋友");
    await t.mutation(api.users.setNickname, { userId: deviceId, nickname: "小李" });
    expect((await t.query(api.users.getByDevice, { deviceId: "dev-nick" }))?.nickname).toBe(
      "小李",
    );
  });

  it("setLang stores the interface language and is owner-only", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_LANG_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const bob = t.withIdentity({ subject: "user_LANG_B", name: "Bob" });
    await bob.mutation(api.users.loginWithWorkos, {});

    await alice.mutation(api.users.setLang, { userId: aliceId, lang: "en" });
    expect((await alice.query(api.users.me, {}))?.lang).toBe("en");
    await alice.mutation(api.users.setLang, { userId: aliceId, lang: "zh" });
    expect((await alice.query(api.users.me, {}))?.lang).toBe("zh");
    await expect(
      bob.mutation(api.users.setLang, { userId: aliceId, lang: "en" }),
    ).rejects.toThrow();
    // Device-mode users (no WorkOS identity) can set it too.
    const deviceId = await makeUser(t, "dev-lang", "阿泽");
    await t.mutation(api.users.setLang, { userId: deviceId, lang: "en" });
    expect((await t.query(api.users.getByDevice, { deviceId: "dev-lang" }))?.lang).toBe(
      "en",
    );
  });
});

describe("cross-conversation search", () => {
  it("finds what was said across the user's own sessions only", async () => {
    const t = makeT();
    const alice = await makeUser(t, "dev-xsearch-a", "阿泽");
    const bob = await makeUser(t, "dev-xsearch-b", "小北");
    const a1 = await makeSession(t, alice);
    const a2 = await makeSession(t, alice);
    const b1 = await makeSession(t, bob);
    await t.mutation(internal.sidecar.addUserRemark, {
      sessionId: a1,
      text: "yesterday we played the legendary sword quest",
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId: a2,
      kind: "remark",
      text: "that legendary combo was clean",
      tags: [],
    });
    await t.mutation(internal.sidecar.addUserRemark, {
      sessionId: b1,
      text: "legendary mode is fun",
    });

    const hits = await t.query(api.sidecar.searchAllRemarks, {
      userId: alice,
      term: "legendary",
    });
    expect(hits.map((h) => h.sessionId).sort()).toEqual([a1, a2].sort());
    expect(hits.every((h) => h.sessionTitle === "测试会话")).toBe(true);
    // Another user sees only their own hit.
    const bobHits = await t.query(api.sidecar.searchAllRemarks, {
      userId: bob,
      term: "legendary",
    });
    expect(bobHits.map((h) => h.sessionId)).toEqual([b1]);
    // Terms shorter than 2 chars return nothing; unknowns return nothing.
    expect(
      await t.query(api.sidecar.searchAllRemarks, { userId: alice, term: "l" }),
    ).toEqual([]);
    expect(
      await t.query(api.sidecar.searchAllRemarks, { userId: alice, term: "zzzznope" }),
    ).toEqual([]);
  });

  it("matches Chinese sub-terms (Convex's search index did not)", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-xsearch-cn", "阿泽");
    const sessionId = await makeSession(t, userId);
    await t.mutation(internal.sidecar.addUserRemark, {
      sessionId,
      text: "我昨天吃了一个超级大苹果",
    });
    const hits = await t.query(api.sidecar.searchAllRemarks, {
      userId,
      term: "苹果",
    });
    expect(hits.length).toBe(1);
    expect(hits[0].text).toContain("苹果");
    // In-session search matches the same way.
    const inSession = await t.query(api.sidecar.findRemarks, {
      sessionId,
      term: "苹果",
    });
    expect(inSession.length).toBe(1);
    // Case-insensitive for English too.
    const miss = await t.query(api.sidecar.findRemarks, { sessionId, term: "香蕉" });
    expect(miss).toEqual([]);
  });

  it("skips error rows and refuses other accounts", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_XSEARCH_A" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, { nickname: "Alice" });
    const bob = t.withIdentity({ subject: "user_XSEARCH_B" });
    const sessionId = await t.run(async (ctx) =>
      ctx.db.insert("sessions", {
        title: "讨论",
        persona: "friend",
        status: "live",
        threadId: "thread-xsearch",
        startedAt: Date.now(),
        userId: aliceId,
      }),
    );
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "remark",
      text: "⚠️ something legendary went wrong",
      tags: [],
    });
    await t.mutation(internal.sidecar.addUserRemark, {
      sessionId,
      text: "a legendary turn",
    });
    const hits = await alice.query(api.sidecar.searchAllRemarks, {
      userId: aliceId,
      term: "legendary",
    });
    expect(hits.length).toBe(1);
    expect(hits[0].role).toBe("user");
    await expect(
      bob.query(api.sidecar.searchAllRemarks, { userId: aliceId, term: "legendary" }),
    ).rejects.toThrow();
  });
});

describe("memories", () => {
  it("saveMemories skips duplicates, blanks and trims long text", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "阿泽");
    const long = "长".repeat(300);
    const inserted = await t.mutation(internal.sidecar.saveMemories, {
      userId,
      items: [
        { text: "用户喜欢 AI", kind: "preference" },
        { text: "用户喜欢 AI", kind: "preference" },
        { text: "   ", kind: "fact" },
        { text: long, kind: "event" },
      ],
    });
    expect(inserted).toHaveLength(2);
    expect(inserted[1].text.length).toBe(200);

    const again = await t.mutation(internal.sidecar.saveMemories, {
      userId,
      items: [{ text: "用户喜欢 AI", kind: "preference" }],
    });
    expect(again).toEqual([]);

    const list = await t.query(api.sidecar.listMemories, { userId });
    expect(list).toHaveLength(2);
  });

  it("deleteMemory removes only that memory", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "阿泽");
    await t.mutation(internal.sidecar.saveMemories, {
      userId,
      items: [
        { text: "一", kind: "fact" },
        { text: "二", kind: "fact" },
      ],
    });
    const list = await t.query(api.sidecar.listMemories, { userId });
    await t.mutation(api.sidecar.deleteMemory, { memoryId: list[0]._id });
    const after = await t.query(api.sidecar.listMemories, { userId });
    expect(after.map((m) => m.text)).toEqual(["一"]);
  });

  it("memories are scoped to their user", async () => {
    const t = makeT();
    const a = await makeUser(t, "dev-a", "A");
    const b = await makeUser(t, "dev-b", "B");
    await t.mutation(internal.sidecar.saveMemories, {
      userId: a,
      items: [{ text: "A 的事", kind: "fact" }],
    });
    expect(await t.query(api.sidecar.listMemories, { userId: b })).toEqual([]);
  });
});

describe("topics", () => {
  it("createTopic starts pending; setTopicStatus moves it out of the pending list", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "阿泽");
    const topicId = await t.mutation(internal.sidecar.createTopic, {
      userId,
      title: "驾照考得怎么样",
      seed: "驾照考得怎么样？",
    });
    let pending = await t.query(internal.sidecar.listPendingTopicsInternal, { userId });
    expect(pending.map((x) => x._id)).toEqual([topicId]);

    await t.mutation(internal.sidecar.setTopicStatus, { topicId, status: "used" });
    pending = await t.query(internal.sidecar.listPendingTopicsInternal, { userId });
    expect(pending).toEqual([]);
    const topic = await t.query(internal.sidecar.getTopicInternal, { topicId });
    expect(topic?.status).toBe("used");
  });
});

describe("sessions and remarks", () => {
  it("listSessions returns one user's sessions newest first", async () => {
    const t = makeT();
    const a = await makeUser(t, "dev-a", "A");
    const b = await makeUser(t, "dev-b", "B");
    const s1 = await makeSession(t, a);
    const s2 = await makeSession(t, b);
    const s1b = await t.run(async (ctx) =>
      ctx.db.insert("sessions", {
        title: "后开的一场",
        persona: "friend",
        status: "live",
        threadId: "thread-later",
        startedAt: Date.now() + 1000,
        userId: a,
      }),
    );
    const onlyA = await t.query(api.sidecar.listSessions, { userId: a });
    expect(onlyA.map((s) => s._id)).toEqual([s1b, s1]);
    expect(onlyA.some((s) => s._id === s2)).toBe(false);
    const onlyB = await t.query(api.sidecar.listSessions, { userId: b });
    expect(onlyB.map((s) => s._id)).toEqual([s2]);
  });

  it("keeps a WorkOS account's memories, sessions and remarks to that identity", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_ALICE", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const bob = t.withIdentity({ subject: "user_BOB", name: "Bob" });
    await bob.mutation(api.users.loginWithWorkos, {});

    const sessionId = await makeSession(t, aliceId);
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "Alice 的秘密" });
    const memoryId = await t.run(async (ctx) =>
      ctx.db.insert("memories", {
        userId: aliceId,
        text: "Alice 喜欢手冲咖啡",
        kind: "preference",
        source: "chat",
        createdAt: Date.now(),
      }),
    );

    // Anonymous (device-style) calls and another WorkOS identity are refused.
    await expect(t.query(api.sidecar.listMemories, { userId: aliceId })).rejects.toThrow();
    await expect(t.query(api.sidecar.listSessions, { userId: aliceId })).rejects.toThrow();
    await expect(t.query(api.sidecar.getSession, { sessionId })).rejects.toThrow();
    await expect(t.query(api.sidecar.listRemarks, { sessionId })).rejects.toThrow();
    await expect(t.mutation(api.sidecar.deleteSession, { sessionId })).rejects.toThrow();
    await expect(t.mutation(api.users.setProactive, { userId: aliceId, enabled: false })).rejects.toThrow();
    await expect(bob.query(api.sidecar.listMemories, { userId: aliceId })).rejects.toThrow();
    await expect(bob.query(api.sidecar.listRemarks, { sessionId })).rejects.toThrow();
    await expect(bob.mutation(api.sidecar.deleteMemory, { memoryId })).rejects.toThrow();
    await expect(t.mutation(api.sidecar.deleteMemory, { memoryId })).rejects.toThrow();

    // The owner can read and delete their own data.
    expect((await alice.query(api.sidecar.listMemories, { userId: aliceId })).map((m) => m.text)).toEqual([
      "Alice 喜欢手冲咖啡",
    ]);
    expect((await alice.query(api.sidecar.listRemarks, { sessionId })).map((r) => r.text)).toEqual([
      "Alice 的秘密",
    ]);
    expect((await alice.query(api.sidecar.getSession, { sessionId }))?._id).toBe(sessionId);
    await alice.mutation(api.users.setProactive, { userId: aliceId, enabled: false });
    await alice.mutation(api.sidecar.deleteMemory, { memoryId });
    expect(await alice.query(api.sidecar.listMemories, { userId: aliceId })).toEqual([]);
  });

  it("device-mode users (no WorkOS identity) keep working without an account", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "阿泽");
    const sessionId = await makeSession(t, userId);
    expect(await t.query(api.sidecar.listSessions, { userId })).toHaveLength(1);
    expect((await t.query(api.sidecar.getSession, { sessionId }))?._id).toBe(sessionId);
    expect(await t.query(api.sidecar.listRemarks, { sessionId })).toEqual([]);
    await t.mutation(api.users.setProactive, { userId, enabled: false });
  });

  it("getLatestLiveSessionInternal skips ended sessions", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "A");
    await makeSession(t, userId, "ended");
    expect(
      await t.query(internal.sidecar.getLatestLiveSessionInternal, { userId }),
    ).toBeNull();
    const live = await makeSession(t, userId, "live");
    const found = await t.query(internal.sidecar.getLatestLiveSessionInternal, { userId });
    expect(found?._id).toBe(live);
  });

  it("ensureSession reuses the live session but applies a new persona and title", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "A");
    const live = await makeSession(t, userId, "live");
    const again = await t.mutation(api.sidecar.ensureSession, {
      userId,
      persona: "roast",
      title: "深夜吐槽",
    });
    expect(again).toBe(live);
    let session = await t.query(api.sidecar.getSession, { sessionId: live });
    expect(session?.persona).toBe("roast");
    expect(session?.title).toBe("深夜吐槽");
    // Without a title the existing one stays.
    await t.mutation(api.sidecar.ensureSession, { userId, persona: "coach" });
    session = await t.query(api.sidecar.getSession, { sessionId: live });
    expect(session?.persona).toBe("coach");
    expect(session?.title).toBe("深夜吐槽");
  });

  it("lastUserRemarkAtInternal reports the newest user message only", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "A");
    const sessionId = await makeSession(t, userId);
    expect(
      await t.query(internal.sidecar.lastUserRemarkAtInternal, { sessionId }),
    ).toBeNull();
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "greeting",
      text: "嗨",
      tags: [],
    });
    expect(
      await t.query(internal.sidecar.lastUserRemarkAtInternal, { sessionId }),
    ).toBeNull();
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "在吗" });
    const at = await t.query(internal.sidecar.lastUserRemarkAtInternal, {
      sessionId,
    });
    expect(typeof at).toBe("number");
  });

  it("listRemarks serves the newest 200 remarks in chronological order", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "A");
    const sessionId = await makeSession(t, userId);
    await t.run(async (ctx) => {
      for (let i = 0; i < 205; i++) {
        await ctx.db.insert("remarks", {
          sessionId,
          role: "agent",
          kind: "reply",
          text: `#${i}`,
          createdAt: 1000 + i,
        });
      }
    });
    const remarks = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(remarks).toHaveLength(200);
    expect(remarks[0].text).toBe("#5");
    expect(remarks[199].text).toBe("#204");
  });

  it("listRemarks attaches the snapshot URL for screenshot remarks", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "A");
    const sessionId = await makeSession(t, userId);
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["img"], { type: "image/jpeg" })),
    );
    const snapshotId = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId,
        takenAt: Date.now(),
      }),
    );
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "remark",
      text: "看这一屏",
      snapshotId,
      score: 6,
      tags: [],
    });
    const remarks = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(remarks[0].snapshotUrl).toBeTruthy();
  });

  it("remarks come back oldest first and deleteSession cleans everything up", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-a", "A");
    const sessionId = await makeSession(t, userId);
    await t.mutation(internal.sidecar.addUserRemark, {
      sessionId,
      text: "第一条",
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "第二条",
      tags: ["联网"],
    });
    const remarks = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(remarks.map((r) => r.text)).toEqual(["第一条", "第二条"]);
    expect(remarks[0].role).toBe("user");
    expect(remarks[1].tags).toEqual(["联网"]);

    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["fake-jpeg"], { type: "image/jpeg" })),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId,
        takenAt: Date.now(),
      }),
    );
    const snapshots = await t.query(api.sidecar.listSnapshots, { sessionId });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].url).toBeTruthy();

    await t.mutation(api.sidecar.deleteSession, { sessionId });
    await drainAllCleanups(t);
    expect(await t.query(api.sidecar.listRemarks, { sessionId })).toEqual([]);
    expect(await t.query(api.sidecar.listSnapshots, { sessionId })).toEqual([]);
    expect(await t.query(api.sidecar.getSession, { sessionId })).toBeNull();
    const blob = await t.run(async (ctx) => ctx.storage.get(storageId));
    expect(blob).toBeNull();
  });
});

describe("memory edit + persona switch", () => {
  it("updateMemory rewrites the text, trims it, rejects blanks and keeps authz", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_EDIT_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const bob = t.withIdentity({ subject: "user_EDIT_B", name: "Bob" });
    await bob.mutation(api.users.loginWithWorkos, {});
    const memoryId = await t.run(async (ctx) =>
      ctx.db.insert("memories", {
        userId: aliceId,
        text: "喜欢手冲咖啡",
        kind: "preference",
        source: "chat",
        createdAt: Date.now(),
      }),
    );

    await expect(
      alice.mutation(api.sidecar.updateMemory, { memoryId, text: "   " }),
    ).rejects.toThrow(/不能为空/);
    await expect(
      bob.mutation(api.sidecar.updateMemory, { memoryId, text: "Hacked" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.sidecar.updateMemory, { memoryId, text: "Anon" }),
    ).rejects.toThrow();

    await alice.mutation(api.sidecar.updateMemory, {
      memoryId,
      text: "  喜欢浅烘的手冲咖啡  ",
    });
    const mine = await alice.query(api.sidecar.listMemories, { userId: aliceId });
    expect(mine[0].text).toBe("喜欢浅烘的手冲咖啡");
    await alice.mutation(api.sidecar.updateMemory, {
      memoryId,
      text: "长".repeat(300),
    });
    const after = await alice.query(api.sidecar.listMemories, { userId: aliceId });
    expect(after[0].text).toHaveLength(200);
    await expect(
      alice.mutation(api.sidecar.updateMemory, {
        memoryId: "nonexistent" as typeof memoryId,
        text: "x",
      }),
    ).rejects.toThrow();
  });

  it("setPersona changes a live conversation's persona but not an ended one", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-persona", "阿泽");
    const sessionId = await makeSession(t, userId);
    await t.mutation(api.sidecar.setPersona, { sessionId, persona: "roast" });
    expect((await t.query(api.sidecar.getSession, { sessionId }))?.persona).toBe(
      "roast",
    );
    await t.mutation(api.sidecar.setPersona, { sessionId, persona: "roast" });
    expect((await t.query(api.sidecar.getSession, { sessionId }))?.persona).toBe(
      "roast",
    );
    const ended = await makeSession(t, userId, "ended");
    await expect(
      t.mutation(api.sidecar.setPersona, { sessionId: ended, persona: "coach" }),
    ).rejects.toThrow(/结束/);
  });
});

describe("streaming reply patches", () => {
  it("a streamed reply is inserted as streaming and patched to its final form", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-stream", "阿泽");
    const sessionId = await makeSession(t, userId);
    const remarkId = await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "紧张正常。",
      tags: [],
      streaming: true,
    });
    if (remarkId === null) throw new Error("Expected a direct remark to be inserted");
    let list = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(list[0].streaming).toBe(true);
    expect(list[0].text).toBe("紧张正常。");

    await t.mutation(internal.sidecar.updateAgentRemark, {
      remarkId,
      text: "紧张正常。我刚帮你查了。",
    });
    list = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(list[0].text).toBe("紧张正常。我刚帮你查了。");
    expect(list[0].streaming).toBe(true);

    await t.mutation(internal.sidecar.updateAgentRemark, {
      remarkId,
      text: "紧张正常。我刚帮你查了。周三上午人不多。",
      streaming: false,
      tags: ["联网"],
      focus: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 },
    });
    list = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(list[0].streaming).toBe(false);
    expect(list[0].tags).toEqual(["联网"]);
    expect(list[0].focus).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.1 });
    // An update with nothing to change is a no-op, not an error.
    await t.mutation(internal.sidecar.updateAgentRemark, { remarkId });
    expect((await t.query(api.sidecar.listRemarks, { sessionId }))[0].text).toContain(
      "周三上午人不多",
    );
  });

  it("deleteAgentRemark removes a draft and tolerates a missing id", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-stream2", "阿泽");
    const sessionId = await makeSession(t, userId);
    const remarkId = await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "草稿",
      tags: [],
      streaming: true,
    });
    if (remarkId === null) throw new Error("Expected a direct remark to be inserted");
    await t.mutation(internal.sidecar.deleteAgentRemark, { remarkId });
    expect(await t.query(api.sidecar.listRemarks, { sessionId })).toEqual([]);
    await expect(
      t.mutation(internal.sidecar.deleteAgentRemark, { remarkId }),
    ).resolves.toBeNull();
  });
});

describe("regenerateLastReply", () => {
  it("drops the agent reply after the last user message and keeps earlier history", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-regen", "阿泽");
    const sessionId = await makeSession(t, userId);
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "greeting",
      text: "开场白",
      tags: [],
    });
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "第一句" });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "第一次回复",
      tags: [],
    });
    // Backdate nothing; just move on to a later exchange.
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "第二句" });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "这次的回复",
      tags: [],
    });

    const result = await t.mutation(api.sidecar.regenerateLastReply, { sessionId });
    expect(result.removed).toBe(1);
    expect(result.text).toBe("第二句");
    const texts = (await t.query(api.sidecar.listRemarks, { sessionId })).map(
      (r) => r.text,
    );
    // Earlier greeting + first exchange untouched; the last reply is gone.
    expect(texts).toEqual(["开场白", "第一句", "第一次回复", "第二句"]);
  });

  it("rejects a session with no user message and an ended session", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-regen2", "阿泽");
    const sessionId = await makeSession(t, userId);
    await expect(
      t.mutation(api.sidecar.regenerateLastReply, { sessionId }),
    ).rejects.toThrow(/还没有/);

    const ended = await makeSession(t, userId, "ended");
    await t.mutation(internal.sidecar.addUserRemark, { sessionId: ended, text: "x" });
    await expect(
      t.mutation(api.sidecar.regenerateLastReply, { sessionId: ended }),
    ).rejects.toThrow(/结束/);
  });

  it("refuses another account's session (authz)", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_REGEN_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const sessionId = await makeSession(t, aliceId);
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "hi" });
    await expect(
      t.mutation(api.sidecar.regenerateLastReply, { sessionId }),
    ).rejects.toThrow();
    await expect(
      alice.mutation(api.sidecar.regenerateLastReply, { sessionId }),
    ).resolves.toMatchObject({ text: "hi" });
  });
});

describe("renameSession + addMemory", () => {
  it("renameSession trims, clips to 40, rejects blank and enforces authz", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_RENAME_S", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const sessionId = await makeSession(t, aliceId);
    await expect(
      alice.mutation(api.sidecar.renameSession, { sessionId, title: "   " }),
    ).rejects.toThrow(/标题/);
    await expect(
      t.mutation(api.sidecar.renameSession, { sessionId, title: "Hacked" }),
    ).rejects.toThrow();
    await alice.mutation(api.sidecar.renameSession, {
      sessionId,
      title: "  周末夜聊  ",
    });
    expect((await alice.query(api.sidecar.getSession, { sessionId }))?.title).toBe(
      "周末夜聊",
    );
    await alice.mutation(api.sidecar.renameSession, {
      sessionId,
      title: "长".repeat(60),
    });
    expect((await alice.query(api.sidecar.getSession, { sessionId }))?.title).toHaveLength(40);
  });

  it("addMemory stores a manual memory (default 事实), dedupes, trims and enforces authz", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_ADD_M", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    const bob = t.withIdentity({ subject: "user_ADD_M2", name: "Bob" });
    await bob.mutation(api.users.loginWithWorkos, {});

    await expect(
      alice.mutation(api.sidecar.addMemory, { userId: aliceId, text: "   " }),
    ).rejects.toThrow(/不能为空/);
    await expect(
      bob.mutation(api.sidecar.addMemory, { userId: aliceId, text: "Hacked" }),
    ).rejects.toThrow();
    await expect(
      t.mutation(api.sidecar.addMemory, { userId: aliceId, text: "Anon" }),
    ).rejects.toThrow();

    const first = await alice.mutation(api.sidecar.addMemory, {
      userId: aliceId,
      text: "  我对花生过敏  ",
    });
    const again = await alice.mutation(api.sidecar.addMemory, {
      userId: aliceId,
      text: "我对花生过敏",
    });
    expect(again).toBe(first);
    await alice.mutation(api.sidecar.addMemory, {
      userId: aliceId,
      text: "下个月搬家",
      kind: "event",
    });
    const list = await alice.query(api.sidecar.listMemories, { userId: aliceId });
    expect(list.map((m) => m.text).sort()).toEqual(["下个月搬家", "我对花生过敏"].sort());
    const manual = list.find((m) => m.text === "我对花生过敏");
    expect(manual?.kind).toBe("fact");
    expect(manual?.source).toBe("manual");
    const event = list.find((m) => m.text === "下个月搬家");
    expect(event?.kind).toBe("event");
  });
});

describe("idle game chat queries", () => {
  it("latestActivityInfoInternal returns the freshest activity with its timestamp", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-gameinfo", "阿泽");
    const sessionId = await makeSession(t, userId);
    expect(
      await t.query(internal.sidecar.latestActivityInfoInternal, { sessionId }),
    ).toBeNull();
    const takenAt = Date.now() - 60_000;
    const snapshotId = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: await ctx.storage.store(new Blob(["a"], { type: "image/jpeg" })),
        takenAt,
      }),
    );
    await t.mutation(internal.sidecar.setSnapshotActivity, {
      snapshotId,
      activity: "在玩《英雄联盟》",
    });
    const info = await t.query(internal.sidecar.latestActivityInfoInternal, {
      sessionId,
    });
    expect(info).toEqual({ activity: "在玩《英雄联盟》", takenAt });
    // Activity older than 20 minutes is stale.
    const stale = await t.run(async (ctx) => {
      const sid = await ctx.db.insert("snapshots", {
        sessionId: await ctx.db.insert("sessions", {
          title: "旧",
          persona: "friend",
          status: "live",
          threadId: "thread-stale",
          startedAt: Date.now(),
          userId,
        }),
        storageId: await ctx.storage.store(new Blob(["b"], { type: "image/jpeg" })),
        takenAt: Date.now() - 30 * 60_000,
        activity: "在玩《原神》",
      });
      const row = await ctx.db.get("snapshots", sid);
      return row!.sessionId;
    });
    expect(
      await t.query(internal.sidecar.latestActivityInfoInternal, {
        sessionId: stale,
      }),
    ).toBeNull();
  });

  it("lastAgentRemarkAtInternal returns the newest agent line time, skipping errors", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-gameinfo2", "阿泽");
    const sessionId = await makeSession(t, userId);
    expect(
      await t.query(internal.sidecar.lastAgentRemarkAtInternal, { sessionId }),
    ).toBeNull();
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "在吗" });
    expect(
      await t.query(internal.sidecar.lastAgentRemarkAtInternal, { sessionId }),
    ).toBeNull();
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "在的",
      tags: [],
    });
    const at = await t.query(internal.sidecar.lastAgentRemarkAtInternal, {
      sessionId,
    });
    expect(typeof at).toBe("number");
  });
});

describe("screen line intent", () => {
  it("addAgentRemark stores ask/hint intent and listRemarks returns it", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-intent", "阿泽");
    const sessionId = await makeSession(t, userId);
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "remark",
      text: "这个道具是干嘛的？",
      tags: [],
      intent: "ask",
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "remark",
      text: "右下角有个提示。",
      tags: [],
      intent: "hint",
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "remark",
      text: "这波不错。",
      tags: [],
    });
    const list = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(list.map((r) => r.intent)).toEqual(["ask", "hint", undefined]);
  });
});

describe("latestRemark (home-page notice)", () => {
  it("returns the newest agent line, skipping user lines, errors and scorecards", async () => {
    const s = await test_latestRemark();
    expect(s.text).toBe("对了，考试怎么样了？");
    expect(s.kind).toBe("proactive");
  });

  async function test_latestRemark() {
    const t = makeT();
    const userId = await makeUser(t, "dev-notice", "阿泽");
    const sessionId = await makeSession(t, userId);
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "greeting",
      text: "嗨，今天想聊点什么？",
      tags: [],
    });
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "在吗" });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "在的",
      tags: [],
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "proactive",
      text: "对了，考试怎么样了？",
      tags: ["主动"],
    });
    // Newer rows that must be ignored by the notice.
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "summary",
      text: "收尾记分卡",
      tags: [],
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "⚠️ 模型出错了",
      tags: [],
    });
    const latest = await t.query(api.sidecar.latestRemark, { sessionId });
    return latest as { text: string; kind: string };
  }

  it("is null for a session with nothing said yet", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-notice2", "阿泽");
    const sessionId = await makeSession(t, userId);
    expect(await t.query(api.sidecar.latestRemark, { sessionId })).toBeNull();
  });
});

describe("latest snapshot guard", () => {
  it("latestSnapshotIdInternal points at the newest snapshot of a session", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-latest", "阿泽");
    const sessionId = await makeSession(t, userId);
    expect(
      await t.query(internal.sidecar.latestSnapshotIdInternal, { sessionId }),
    ).toBeNull();
    const first = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: await ctx.storage.store(new Blob(["a"], { type: "image/jpeg" })),
        takenAt: Date.now() - 5000,
      }),
    );
    const second = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: await ctx.storage.store(new Blob(["b"], { type: "image/jpeg" })),
        takenAt: Date.now(),
      }),
    );
    const latest = await t.query(internal.sidecar.latestSnapshotIdInternal, {
      sessionId,
    });
    expect(latest).toBe(second);
    expect(latest).not.toBe(first);
  });
});

describe("focus box", () => {
  it("addAgentRemark stores a focus box and listRemarks returns it", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-focus", "阿泽");
    const sessionId = await makeSession(t, userId);
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "remark",
      text: "看这个按钮",
      tags: [],
      focus: { x: 0.6, y: 0.2, w: 0.1, h: 0.06 },
    });
    await t.mutation(internal.sidecar.addAgentRemark, {
      sessionId,
      kind: "reply",
      text: "没有指向",
      tags: [],
    });
    const remarks = await t.query(api.sidecar.listRemarks, { sessionId });
    expect(remarks[0].focus).toEqual({ x: 0.6, y: 0.2, w: 0.1, h: 0.06 });
    expect(remarks[1].focus).toBeUndefined();
  });
});

describe("screen activity", () => {
  it("setSnapshotActivity stores a label and latestActivityInternal returns the freshest fresh one", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-act", "阿泽");
    const sessionId = await makeSession(t, userId);
    expect(
      await t.query(internal.sidecar.latestActivityInternal, { sessionId }),
    ).toBeNull();

    const older = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: await ctx.storage.store(new Blob(["a"], { type: "image/jpeg" })),
        takenAt: Date.now() - 30 * 60_000,
      }),
    );
    const newer = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: await ctx.storage.store(new Blob(["b"], { type: "image/jpeg" })),
        takenAt: Date.now() - 1000,
      }),
    );
    await t.mutation(internal.sidecar.setSnapshotActivity, {
      snapshotId: older,
      activity: "在玩《原神》",
    });
    await t.mutation(internal.sidecar.setSnapshotActivity, {
      snapshotId: newer,
      activity: "在看视频",
    });
    // Only fresh snapshots count: the 30-minute-old activity is ignored.
    expect(
      await t.query(internal.sidecar.latestActivityInternal, { sessionId }),
    ).toBe("在看视频");

    await t.mutation(internal.sidecar.setSnapshotActivity, {
      snapshotId: newer,
      activity: "长".repeat(80),
    });
    expect(
      await t.query(internal.sidecar.latestActivityInternal, { sessionId }),
    ).toHaveLength(40);
  });

  it("listSnapshots exposes the activity field for the feed chip", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-act2", "阿泽");
    const sessionId = await makeSession(t, userId);
    const snapshotId = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: await ctx.storage.store(new Blob(["c"], { type: "image/jpeg" })),
        takenAt: Date.now(),
      }),
    );
    await t.mutation(internal.sidecar.setSnapshotActivity, {
      snapshotId,
      activity: "在写代码",
    });
    const list = await t.query(api.sidecar.listSnapshots, { sessionId });
    expect(list[0].activity).toBe("在写代码");
    expect(list[0].url).toBeTruthy();
  });
});

describe("site files", () => {
  it("registerFile replaces a path and removeFile deletes the blob", async () => {
    const t = makeT();
    const store = (text: string) =>
      t.run(async (ctx) =>
        ctx.storage.store(new Blob([text], { type: "text/html" })),
      );
    const first = await store("v1");
    await t.mutation(internal.site.registerFile, { path: "/index.html", storageId: first });
    const second = await store("v2");
    await t.mutation(internal.site.registerFile, { path: "index.html", storageId: second });

    const files = await t.query(internal.site.listFiles, {});
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe("/index.html");
    expect(files[0].contentType).toBe("text/html; charset=utf-8");
    expect(await t.run(async (ctx) => ctx.storage.get(first))).toBeNull();

    await t.mutation(internal.site.removeFile, { fileId: files[0]._id });
    expect(await t.query(internal.site.listFiles, {})).toEqual([]);
    expect(await t.run(async (ctx) => ctx.storage.get(second))).toBeNull();
  });
});

describe("tts clip cache", () => {
  it("saveClip replaces the blob for the same key", async () => {
    const t = makeT();
    const store = (text: string) =>
      t.run(async (ctx) =>
        ctx.storage.store(new Blob([text], { type: "audio/wav" })),
      );
    const a = await store("clip-a");
    await t.mutation(internal.ttsStore.saveClip, { key: "v|chinese|你好", storageId: a });
    const hit = await t.query(internal.ttsStore.getClip, { key: "v|chinese|你好" });
    expect(hit?.storageId).toBe(a);

    const b = await store("clip-b");
    await t.mutation(internal.ttsStore.saveClip, { key: "v|chinese|你好", storageId: b });
    const hit2 = await t.query(internal.ttsStore.getClip, { key: "v|chinese|你好" });
    expect(hit2?.storageId).toBe(b);
    expect(await t.run(async (ctx) => ctx.storage.get(a))).toBeNull();
    expect(await t.query(internal.ttsStore.getClip, { key: "other" })).toBeNull();
  });
});

describe("rate limits", () => {
  it("caps upload URLs per caller and does not block another caller", async () => {
    const t = makeT();
    // The `uploads` bucket holds 20 tokens for the shared anonymous caller.
    for (let i = 0; i < 20; i++) {
      await t.mutation(api.sidecar.generateUploadUrl, {});
    }
    await expect(t.mutation(api.sidecar.generateUploadUrl, {})).rejects.toThrow(/太频繁/);
    // A signed-in identity has its own bucket.
    const alice = t.withIdentity({ subject: "user_RL_ALICE" });
    await expect(alice.mutation(api.sidecar.generateUploadUrl, {})).resolves.toBeTruthy();
  });

  it("caps repeated device sign-ins from the same device only", async () => {
    const t = makeT();
    for (let i = 0; i < 5; i++) {
      await t.mutation(api.users.login, { deviceId: "dev-rl", nickname: "x" });
    }
    await expect(
      t.mutation(api.users.login, { deviceId: "dev-rl", nickname: "x" }),
    ).rejects.toThrow(/太频繁/);
    await expect(
      t.mutation(api.users.login, { deviceId: "dev-other", nickname: "y" }),
    ).resolves.toBeTruthy();
  });

  it("caps chat turns per user without affecting other users", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-rl", "阿泽");
    const sessionId = await makeSession(t, userId);
    // `ask` allows a burst of 6 per user; each call consumes one.
    for (let i = 0; i < 6; i++) {
      await t.action(api.sidecar.ask, { sessionId, text: `第 ${i} 句` });
    }
    await expect(
      t.action(api.sidecar.ask, { sessionId, text: "太多了" }),
    ).rejects.toThrow(/太频繁/);
    // Another user has their own bucket.
    const otherUser = await makeUser(t, "dev-rl2", "小李");
    const otherSession = await makeSession(t, otherUser);
    await expect(
      t.action(api.sidecar.ask, { sessionId: otherSession, text: "另一人" }),
    ).resolves.toBeNull();
  });
});

describe("look budget brake", () => {
  it("drops looks once the rolling hour's budget is spent", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-budget", "阿泽");
    const sessionId = await makeSession(t, userId);
    const now = Date.now();
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(
        new Blob(["x"], { type: "image/jpeg" }),
      );
      for (let i = 0; i < LOOK_BUDGET_PER_HOUR; i++) {
        await ctx.db.insert("snapshots", {
          sessionId,
          storageId,
          takenAt: now - (i + 1) * 1000,
        });
      }
    });
    expect(
      await t.query(internal.sidecar.looksInLastHourInternal, { sessionId }),
    ).toBe(LOOK_BUDGET_PER_HOUR);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["y"], { type: "image/jpeg" })),
    );
    const res = await t.action(api.sidecar.look, { sessionId, storageId });
    expect(res.overBudget).toBe(true);
    expect(res.snapshotId).toBeNull();
    const stored = await t.run(async (ctx) => ({
      snapshots: (await ctx.db.query("snapshots").collect()).length,
      blob: await ctx.storage.get(storageId),
    }));
    expect(stored.snapshots).toBe(LOOK_BUDGET_PER_HOUR);
    expect(stored.blob).toBeNull();
  });

  it("pulls the brake on the estimated-cost cap even with looks left on the count", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-budget-cost", "阿泽");
    const sessionId = await makeSession(t, userId);
    // One recent look whose tokens cost about the whole hourly cap ($0.30):
    // 1M fresh input tokens at $0.30/M.
    await t.run(async (ctx) => {
      await ctx.db.insert("usageEvents", {
        userId,
        sessionId,
        kind: "look",
        inputTokens: 1_000_000,
        outputTokens: 0,
        at: Date.now(),
      });
    });
    const spend = await t.query(internal.usage.lookSpendInternal, { userId });
    expect(spend.estCostUsd).toBeGreaterThanOrEqual(0.3);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["z"], { type: "image/jpeg" })),
    );
    const res = await t.action(api.sidecar.look, { sessionId, storageId });
    expect(res.overBudget).toBe(true);
    expect(res.snapshotId).toBeNull();
  });

  it("snapshots older than an hour do not count and a look within budget goes through", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-budget2", "阿泽");
    const sessionId = await makeSession(t, userId);
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(
        new Blob(["x"], { type: "image/jpeg" }),
      );
      for (let i = 0; i < 20; i++) {
        await ctx.db.insert("snapshots", {
          sessionId,
          storageId,
          takenAt: twoHoursAgo - i * 1000,
        });
      }
    });
    expect(
      await t.query(internal.sidecar.looksInLastHourInternal, { sessionId }),
    ).toBe(0);
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["y"], { type: "image/jpeg" })),
    );
    const res = await t.action(api.sidecar.look, { sessionId, storageId });
    expect(res.overBudget).toBe(false);
    expect(res.snapshotId).not.toBeNull();
  });
});

describe("quiet hours, cleanup and clear-my-data", () => {
  it("login remembers the timezone offset and setQuietHours clamps hours", async () => {
    const t = makeT();
    const userId = await t.mutation(api.users.login, {
      deviceId: "dev-tz",
      nickname: "阿泽",
      tzOffsetMinutes: -480,
    });
    let user = await t.query(api.users.getByDevice, { deviceId: "dev-tz" });
    expect(user?.tzOffsetMinutes).toBe(-480);

    await t.mutation(api.users.setQuietHours, {
      userId,
      enabled: true,
      startHour: 30,
      endHour: -3,
      tzOffsetMinutes: 9999,
    });
    user = await t.query(api.users.getByDevice, { deviceId: "dev-tz" });
    expect(user?.quietHoursEnabled).toBe(true);
    expect(user?.quietStartHour).toBe(23);
    expect(user?.quietEndHour).toBe(0);
    expect(user?.tzOffsetMinutes).toBe(840);

    await t.mutation(api.users.setQuietHours, { userId, enabled: false });
    user = await t.query(api.users.getByDevice, { deviceId: "dev-tz" });
    expect(user?.quietHoursEnabled).toBe(false);
  });

  it("setQuietHours refuses another account's user", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_QUIET_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    await expect(
      t.mutation(api.users.setQuietHours, { userId: aliceId, enabled: false }),
    ).rejects.toThrow();
    await alice.mutation(api.users.setQuietHours, { userId: aliceId, enabled: false });
    expect((await alice.query(api.users.me, {}))?.quietHoursEnabled).toBe(false);
  });

  it("purgeOldSnapshots removes only snapshots older than the window", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-purge", "阿泽");
    const sessionId = await makeSession(t, userId);
    const store = (text: string) =>
      t.run(async (ctx) =>
        ctx.storage.store(new Blob([text], { type: "image/jpeg" })),
      );
    const oldStorage = await store("old");
    const freshStorage = await store("fresh");
    const oldId = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: oldStorage,
        takenAt: Date.now() - 48 * 3600_000,
      }),
    );
    const freshId = await t.run(async (ctx) =>
      ctx.db.insert("snapshots", {
        sessionId,
        storageId: freshStorage,
        takenAt: Date.now() - 60_000,
      }),
    );
    const purged = await t.mutation(internal.cleanup.purgeOldSnapshots, {
      retentionHours: 24,
    });
    expect(purged).toBe(1);
    expect(await t.run(async (ctx) => ctx.db.get("snapshots", oldId))).toBeNull();
    expect(await t.run(async (ctx) => ctx.db.get("snapshots", freshId))).not.toBeNull();
    expect(await t.run(async (ctx) => ctx.storage.get(oldStorage))).toBeNull();
    expect(await t.run(async (ctx) => (await ctx.storage.get(freshStorage)) !== null)).toBe(true);
  });

  it("clearMyData wipes sessions, remarks, screenshots, memories and topics for that user only", async () => {
    const t = makeT();
    const userId = await makeUser(t, "dev-clear", "阿泽");
    const otherId = await makeUser(t, "dev-clear-other", "小李");
    const sessionId = await makeSession(t, userId);
    const otherSession = await makeSession(t, otherId);
    await t.mutation(internal.sidecar.addUserRemark, { sessionId, text: "我的消息" });
    await t.mutation(internal.sidecar.addUserRemark, {
      sessionId: otherSession,
      text: "别人的消息",
    });
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["img"], { type: "image/jpeg" })),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("snapshots", { sessionId, storageId, takenAt: Date.now() }),
    );
    await t.mutation(internal.sidecar.saveMemories, {
      userId,
      items: [{ text: "阿泽的事", kind: "fact" }],
    });
    await t.mutation(internal.sidecar.saveMemories, {
      userId: otherId,
      items: [{ text: "小李的事", kind: "fact" }],
    });
    await t.mutation(internal.sidecar.createTopic, {
      userId,
      title: "话题",
      seed: "种子",
    });

    const result = await t.mutation(api.sidecar.clearMyData, { userId });
    expect(result.jobId).toBeDefined();
    await drainAllCleanups(t);

    expect(await t.query(api.sidecar.getSession, { sessionId })).toBeNull();
    expect(await t.query(api.sidecar.listMemories, { userId })).toEqual([]);
    expect(await t.run(async (ctx) => ctx.storage.get(storageId))).toBeNull();
    // Other user's data is untouched.
    expect(await t.query(api.sidecar.getSession, { sessionId: otherSession })).not.toBeNull();
    expect((await t.query(api.sidecar.listMemories, { userId: otherId })).map((m) => m.text)).toEqual([
      "小李的事",
    ]);
    // The account row survives so the app keeps working.
    expect(await t.query(api.users.getByDevice, { deviceId: "dev-clear" })).not.toBeNull();
  });

  it("clearMyData refuses anonymous callers for a WorkOS account", async () => {
    const t = makeT();
    const alice = t.withIdentity({ subject: "user_CLEAR_A", name: "Alice" });
    const aliceId = await alice.mutation(api.users.loginWithWorkos, {});
    await makeSession(t, aliceId);
    await expect(t.mutation(api.sidecar.clearMyData, { userId: aliceId })).rejects.toThrow();
    const res = await alice.mutation(api.sidecar.clearMyData, { userId: aliceId });
    expect(res.jobId).toBeDefined();
  });
});
