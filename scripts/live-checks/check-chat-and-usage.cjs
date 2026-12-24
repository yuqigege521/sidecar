// Live check: one conversation round-trip + the usage summary after it.
//   greet lands  →  chat reply streams back  →  usage.summary has tokens and
//   the new cost fields  →  errors log round-trip  →  cleanup.
const { fn, run, sleep, login, newSession, ask, remarks, waitFor, cleanup, check, finish } = require("./lib.cjs");

(async () => {
  const { userId } = await login("live-check 使用量");
  check("device user created", Boolean(userId));

  const sessionId = await newSession(userId);
  const greeted = await waitFor(async () => {
    const list = await remarks(sessionId);
    return list.find((r) => r.kind === "greeting" && r.role === "agent") || null;
  });
  check("greeting lands", Boolean(greeted), greeted ? greeted.text.slice(0, 40) : undefined);

  await ask(sessionId, "今天天气不错，随便聊两句吧");
  const replied = await waitFor(async () => {
    const list = await remarks(sessionId);
    const mine = list.find((r) => r.role === "user");
    const reply = list.find((r) => r.kind === "reply" && r.role === "agent" && !r.streaming);
    return mine && reply ? reply : null;
  });
  check("chat reply lands", Boolean(replied), replied ? replied.text.slice(0, 40) : undefined);

  await sleep(2000);
  const sum = run("usage:summary", { userId });
  check("usage:summary answers", sum.ok);
  if (sum.ok) {
    const s = JSON.parse(sum.out);
    check("usage has model tokens", s.today.inputTokens > 0 && s.today.outputTokens > 0,
      `in ${s.today.inputTokens} / out ${s.today.outputTokens}`);
    check("usage has estimated cost fields",
      s.today.estCostUsd > 0 && typeof s.today.estTtsCostUsd === "number" && s.today.estTotalUsd >= s.today.estCostUsd);
    check("look budget fields present",
      s.lookBudget > 0 && s.lookBudgetUsd > 0 && s.lookSpend && typeof s.lookSpend.estCostUsd === "number");
    check("tts pricing present", s.pricing && s.pricing.ttsPerThousandChars > 0);
  }

  // Error log round-trip (client report → owner-only recent()).
  const rep = run("errors:reportClient", {
    userId,
    message: "live check: this row is a test",
    where: "scripts/live-checks",
  });
  check("errors:reportClient accepts", rep.ok, rep.ok ? undefined : rep.err.slice(0, 120));
  const recent = run("errors:recent", { userId });
  check("errors:recent shows it", recent.ok && JSON.parse(recent.out).some((e) => e.where === "scripts/live-checks"));

  const del = cleanup(sessionId);
  check("session cleaned up", del.ok);
  finish();
})().catch((error) => {
  console.error("ERROR:", error && error.message ? error.message : error);
  process.exit(1);
});
