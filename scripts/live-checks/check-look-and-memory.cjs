// Live check: a screen look (vision model) + memory sedimenting + search.
//   fake-game.jpg  →  look  →  a screen remark (intent/activity)  →  the game
//   is remembered as a preference  →  cross-conversation substring search
//   finds what was said (Chinese sub-term)  →  cleanup.
const { fn, run, sleep, login, newSession, ask, upload, remarks, waitFor, cleanup, check, warn, finish } = require("./lib.cjs");

(async () => {
  const { userId } = await login("live check 看屏");
  const sessionId = await newSession(userId);
  await waitFor(async () => {
    const list = await remarks(sessionId);
    return list.some((r) => r.kind === "greeting") || null;
  });

  const before = (await remarks(sessionId)).length;
  const storageId = await upload("fake-game.jpg");
  const look = run("sidecar:look", { sessionId, storageId });
  check("sidecar.look accepted the frame", look.ok, look.ok ? undefined : look.err.slice(0, 120));
  const remark = await waitFor(async () => {
    const list = await remarks(sessionId);
    const fresh = list.slice(before).filter((r) => r.kind === "remark" && r.role === "agent");
    return fresh[fresh.length - 1] || null;
  }, { tries: 25 });
  check("screen remark lands (or model skipped)", remark === null || Boolean(remark.text),
    remark ? `${remark.intent || "note"}: ${remark.text.slice(0, 36)}` : "skipped this frame");

  await sleep(2500);
  const readMemories = () => {
    const mem = run("sidecar:listMemories", { userId });
    return mem.ok ? JSON.parse(mem.out).map((m) => m.text) : [];
  };
  let memories = readMemories();
  if (!memories.some((m) => m.includes("英雄联盟"))) {
    // The model doesn't always fill in `game` (it may ask about the hero
    // instead) — one more frame, then report without failing the run.
    const again = await upload("fake-game.jpg");
    run("sidecar:look", { sessionId, storageId: again, note: "changed" });
    await sleep(12000);
    memories = readMemories();
  }
  // Depends on model output, so a miss is a WARN, not a failure.
  warn("game recognised and remembered", memories.some((m) => m.includes("英雄联盟")), memories.join(" | ") || "(none)");

  // Search what was said (substring; works for Chinese).
  await ask(sessionId, "我昨天吃了一个超级大苹果");
  await sleep(9000);
  const hits = await run("sidecar:searchAllRemarks", { userId, term: "苹果" });
  check("cross-conversation search finds Chinese sub-term",
    hits.ok && JSON.parse(hits.out).length > 0, hits.ok ? `${JSON.parse(hits.out).length} hits` : hits.err.slice(0, 100));

  const del = cleanup(sessionId);
  check("session cleaned up", del.ok);
  finish();
})().catch((error) => {
  console.error("ERROR:", error && error.message ? error.message : error);
  process.exit(1);
});
