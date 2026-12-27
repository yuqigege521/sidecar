// Publish scope: one generated device account, one synthetic text question.
// No existing user's transcript, screenshots, memories or account is read.
const { randomUUID } = require("node:crypto");
const h = require("./lib.cjs");

(async () => {
  let deviceId;
  let userId;
  try {
    const login = await h.login("Idempotency check");
    deviceId = login.deviceId;
    userId = login.userId;
    const sessionId = await h.newSession(userId);
    const clientRequestId = randomUUID();
    await Promise.all([
      h.client.action(h.fn("sidecar:ask"), {
        sessionId,
        text: "Please explain JavaScript variable hoisting in one short sentence.",
        spoken: true,
        clientRequestId,
      }),
      h.client.action(h.fn("sidecar:ask"), {
        sessionId,
        text: "Please explain JavaScript variable hoisting in one short sentence.",
        spoken: true,
        clientRequestId,
      }),
    ]);
    const before = await h.remarks(sessionId);
    h.check("one concurrent input ID creates exactly one user message",
      before.filter((row) => row.role === "user").length === 1);

    const result = await h.waitFor(async () => {
      const rows = await h.remarks(sessionId);
      if (rows.some((row) => row.role === "agent" && row.text.startsWith("⚠️"))) {
        throw new Error("The isolated live model reply failed");
      }
      return rows.some((row) => row.role === "agent") ? rows : null;
    }, { tries: 40, every: 2000 });
    h.check("a real answer is generated for the accepted synthetic question", Boolean(result));
    await h.sleep(2000);
    const after = await h.remarks(sessionId);
    h.check("one concurrent input ID creates exactly one real agent reply",
      after.filter((row) => row.role === "user").length === 1 &&
      after.filter((row) => row.kind === "reply").length === 1);
  } catch (error) {
    h.check("isolated live duplicate-reply check", false, error instanceof Error ? error.message : String(error));
  } finally {
    if (userId && deviceId) {
      try {
        const { jobId } = await h.client.mutation(h.fn("sidecar:clearMyData"), { userId });
        const done = await h.waitFor(async () => {
          const progress = h.run("cleanupTasks:cleanupProgress", { jobId });
          if (!progress.ok) throw new Error("Cannot read the isolated cleanup progress");
          const job = JSON.parse(progress.out);
          return job?.stage === "done" ? job : null;
        }, { tries: 45, every: 1000 });
        h.check("the isolated test user's data is fully cleaned up", done !== null);
      } catch (error) {
        h.check("isolated test-user cleanup", false, error instanceof Error ? error.message : String(error));
      }
    }
    h.finish();
  }
})();
