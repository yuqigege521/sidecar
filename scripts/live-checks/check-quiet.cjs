// Live quiet and admission contract checks against the existing deployment.
const { login, newSession, client, fn, ask, upload, remarks, waitFor, cleanup, check, finish, run } = require("./lib.cjs");

(async () => {
  let sessionId = null;
  try {
    const { userId } = await login("安静验证");
    await client.mutation(fn("engagement:heartbeat"), { userId });
    sessionId = await newSession(userId);
    await ask(sessionId, "安静点");
    const quiet = await client.query(fn("users:getAttention"), { userId });
    check("quiet directive persists", quiet.enabled === false && quiet.mode === "respond_only" && quiet.version === 1, JSON.stringify(quiet));
    check("no LLM reply to quiet command", (await remarks(sessionId)).at(-1)?.kind === "control");
    const cronClaim = run("engagement:claimProactive", { userId, expectedVersion: 1 });
    const claimResult = cronClaim.ok ? JSON.parse(cronClaim.out) : {};
    check("automatic producer is rejected", claimResult.claimed === false, cronClaim.out || cronClaim.err);

    await ask(sessionId, "请只回答“仍可回答”，不要说别的话。");
    const answer = await waitFor(async () => (await remarks(sessionId)).find(
      (row) => row.kind === "reply" && row.streaming !== true && !row.text.startsWith("⚠️"),
    ), { tries: 24, every: 2500 });
    check("a user question still receives a real answer", Boolean(answer));

    const silent = await client.action(fn("sidecar:look"), {
      sessionId, storageId: await upload("fake-game.jpg"), auto: true,
    });
    check("automatic screenshot is suppressed and has no model task", silent.snapshotId === null && silent.suppressed === true, JSON.stringify(silent));
    const denied = await client.action(fn("sidecar:prepareLook"), { sessionId });
    check("quiet automatic preflight issues no image permission", denied.allowed === false && denied.suppressed === true);

    const beforeLook = await upload("fake-game.jpg");
    const currentLook = await upload("fake-dialog.jpg");
    const manual = await client.action(fn("sidecar:look"), {
      sessionId, previousStorageId: beforeLook, storageId: currentLook,
      previousCapturedAt: Date.now() - 500, capturedAt: Date.now(), auto: false,
    });
    check("explicit manual look still works", Boolean(manual.snapshotId) && !manual.overBudget && !manual.suppressed, JSON.stringify(manual));
    const paired = await client.query(fn("sidecar:listSnapshots"), { sessionId });
    const current = paired[0];
    const previous = paired.find((item) => item._id === current?.previousSnapshotId);
    check("requested pair is recorded in order", Boolean(current && previous && current.takenAt - previous.takenAt === 500));
    const manualReply = await waitFor(async () => (await remarks(sessionId)).some(
      (row) => row.kind === "reply" && row.snapshotId === manual.snapshotId && !row.text.startsWith("⚠️"),
    ), { tries: 20, every: 2000 });
    check("manual look produces a direct visual acknowledgement", Boolean(manualReply));

    await client.mutation(fn("users:setAttention"), { userId, mode: "normal" });
    const first = await client.action(fn("sidecar:prepareLook"), { sessionId });
    check("fresh visual permission does not wait for the greeting cadence", first.allowed === true && Boolean(first.reservationAt));
    const paidFrame = await upload("fake-game.jpg");
    const paid = await client.action(fn("sidecar:look"), {
      sessionId, storageId: paidFrame, auto: true, reservationAt: first.reservationAt,
    });
    check("permitted look consumes exactly its permission", Boolean(first.allowed) && Boolean(paid.snapshotId), JSON.stringify(paid));
    const duplicate = await client.action(fn("sidecar:look"), {
      sessionId, storageId: await upload("fake-game.jpg"), auto: true, reservationAt: first.reservationAt,
    });
    check("the same automatic permission cannot be used twice", duplicate.snapshotId === null && duplicate.suppressed === true);
    const limited = await client.action(fn("sidecar:prepareLook"), { sessionId });
    check("automatic events share the interruption cooldown", limited.allowed === false);
  } catch (error) {
    check("quiet live test threw", false, String(error));
  } finally {
    if (sessionId) {
      const result = cleanup(sessionId);
      check("test session cleanup", result.ok, result.out || result.err);
    }
    finish();
  }
})();
