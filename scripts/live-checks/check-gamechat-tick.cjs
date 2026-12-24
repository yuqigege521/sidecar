// Live check: the idle game-chat cron (`proactive.gameChatTick`).
//
// The cron should only speak when: the user has fresh screen activity, has been
// quiet for 3+ minutes, and the agent itself hasn't spoken for 12 minutes.
// This script manufactures that state: it waits until the last agent line is
// past 12 minutes, re-looks at the same screen (ideally the model skips it,
// which refreshes the activity label without adding an agent line), then calls
// `proactive:gameChatTick` and expects a proactive line tagged 游戏.
//
// Takes ~14 minutes (mostly waiting). Set SKIP_GAMECHAT_CHECK=1 to skip.
const { fn, run, sleep, login, newSession, upload, remarks, waitFor, cleanup, check, finish } = require("./lib.cjs");

const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args);

(async () => {
  const { userId } = await login("live check 游戏闲聊");
  const sessionId = await newSession(userId);
  log("session", sessionId);
  await waitFor(async () => {
    const list = await remarks(sessionId);
    return list.some((r) => r.kind === "greeting") || null;
  }, { tries: 20 });
  log("greeting landed");

  // One look so the session has an activity label (and one agent line).
  const storageId = await upload("fake-game.jpg");
  run("sidecar:look", { sessionId, storageId });
  await waitFor(async () => {
    const list = await remarks(sessionId);
    return list.some((r) => r.kind === "remark" && r.role === "agent") || null;
  }, { tries: 20 });
  const agentTimes = (list) => list.filter((r) => r.role === "agent" && !r.text.startsWith("⚠️")).map((r) => r.createdAt);
  let lastAgent = Math.max(...agentTimes(await remarks(sessionId)));
  log("last agent line age (s):", Math.round((Date.now() - lastAgent) / 1000));

  let round = 0;
  while (true) {
    round += 1;
    const waitMs = lastAgent + 12 * 60_000 + 15_000 - Date.now();
    if (waitMs > 0) {
      log(`waiting ${Math.round(waitMs / 60000)} min for the agent's last line to age past 12 min (round ${round})`);
      await sleep(waitMs);
    }
    const before = (await remarks(sessionId)).length;
    const again = await upload("fake-game.jpg");
    run("sidecar:look", { sessionId, storageId: again });
    await sleep(12000);
    const after = await remarks(sessionId);
    const added = after.length - before;
    log(`re-look round ${round}: remarks ${before} -> ${after.length}`);
    lastAgent = Math.max(...agentTimes(after));
    if (added === 0) break; // model skipped it → idle state reached
    if (round >= 3) {
      log("ABORT: the model keeps commenting on the same screen; cannot reach the idle state");
      cleanup(sessionId);
      process.exit(4);
    }
  }
  const idleMin = Math.round((Date.now() - lastAgent) / 60000);
  log(`idle state reached (last agent line ${idleMin} min old); calling proactive:gameChatTick`);

  const beforeTick = (await remarks(sessionId)).length;
  const tick = run("proactive:gameChatTick", {});
  check("gameChatTick runs", tick.ok, tick.ok ? undefined : tick.err.slice(0, 160));
  const delivered = await waitFor(async () => {
    const list = await remarks(sessionId);
    const fresh = list.slice(beforeTick).filter((r) => r.kind === "proactive");
    return fresh[fresh.length - 1] || null;
  }, { tries: 15 });
  check("a proactive game-chat line is delivered", Boolean(delivered), delivered ? delivered.text.slice(0, 60) : undefined);
  check("it is tagged 游戏", Boolean(delivered && (delivered.tags || []).includes("游戏")),
    delivered ? JSON.stringify(delivered.tags) : undefined);

  check("session cleaned up", cleanup(sessionId).ok);
  finish();
})().catch((error) => {
  console.error("ERROR:", error && error.message ? error.message : error);
  process.exit(1);
});
