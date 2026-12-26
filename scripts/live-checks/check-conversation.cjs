// Real deployed conversational acceptance with harmless, purpose-made memories.
// It never touches the user's screenshot or physical display. Only the test
// account's seeded episodes and questions go to the provider as fixture text.
const {
  login, newSession, client, fn, ask, remarks, waitFor, run, check, warn, finish,
  cleanup,
} = require("./lib.cjs");

(async () => {
  let sessionId = null;
  let userId = null;
  let accountDeleted = false;
  try {
    ({ userId } = await login("闲聊上下文验证"));
    sessionId = await newSession(userId);
    await run("memories:saveMemories", {
      userId,
      items: [{ text: "用户正在 Dusk Hero 的 3-10 关挑战", kind: "event" }],
    });
    for (const text of [
      "Dusk Hero 还在 3-10 卡着吗？",
      "要不要我给你想一个过这一关的方法？",
    ]) {
      const old = run("sidecar:addAgentRemark", { sessionId, kind: "reply", text, tags: [] });
      check("old-question fixture is inserted", old.ok, old.err || old.out);
    }
    const answers = [];
    for (const message of ["唉，好无聊啊！", "哎呦，我好无聊啊！", "哼。"]) {
      const before = (await remarks(sessionId)).filter((row) => row.kind === "reply").map((row) => row._id);
      await ask(sessionId, message);
      const response = await waitFor(async () => (await remarks(sessionId)).find(
        (row) => row.kind === "reply" && !before.includes(row._id)
          && row.streaming !== true && !row.text.startsWith("⚠️"),
      ), { tries: 26, every: 2500 });
      check(`text-only prompt has a real reply: ${message}`, Boolean(response));
      if (response) {
        answers.push(response.text);
        console.log(`MODEL REPLY ${JSON.stringify(response.text)}`);
        check("plain chat does not invent screenshot transport/status",
          !/截图|上传|传上来|没传到|黑乎乎/.test(response.text), response.text);
        const questions = (response.text.match(/[?？]/g) ?? []).length;
        console.log(`QUESTIONS ${questions}`);
        if (questions > 1) warn("a conversational reply has multiple questions", false, response.text);
      }
    }
    check("two repeated feelings need not get the identical reply",
      answers.length >= 2 && answers[0].trim() !== answers[1].trim(), JSON.stringify(answers));
    const snapshots = await client.query(fn("sidecar:listSnapshots"), { sessionId });
    check("ordinary conversation does not attach historical screenshots", snapshots.length === 0);
    const memories = run("sidecar:listMemories", { userId });
    check("the memory panel remains available after topical filtering", memories.ok, memories.err);
    if (memories.ok) {
      check("relevance filtering does not delete existing facts",
        JSON.parse(memories.out).some((memory) => memory.text === "用户正在 Dusk Hero 的 3-10 关挑战"));
    }
    const account = await client.mutation(fn("sidecar:clearMyData"), { userId });
    if (account?.jobId) {
      const done = await waitFor(async () => {
        const jobResult = run("cleanupTasks:cleanupProgress", { jobId: account.jobId });
        if (!jobResult.ok) return null;
        const job = JSON.parse(jobResult.out);
        return job?.stage === "done" ? job : null;
      }, { tries: 30, every: 500 });
      accountDeleted = Boolean(done);
      check("all disposable test-account data is cleaned", accountDeleted, JSON.stringify(done));
    } else {
      check("account cleanup is queued", false, JSON.stringify(account));
    }
    console.log("Synthetic fixture only: unrelated old memory + two old questions; no user display data.");
  } catch (error) {
    check("conversation live test threw", false, String(error));
  } finally {
    if (sessionId && !accountDeleted) {
      const result = cleanup(sessionId);
      check("conversation cleanup", result.ok, result.out || result.err);
    } else if (accountDeleted) {
      console.log("The completed account deletion already includes this conversation.");
    }
    finish();
  }
})();
