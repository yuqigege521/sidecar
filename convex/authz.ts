import { internal } from "./_generated/api";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";

type Ctx = QueryCtx | MutationCtx;

/**
 * Accounts (WorkOS AuthKit) own their data: rows created through sign-in carry
 * a `workosId`, and only the signed-in identity with that subject may read or
 * change them. Device-mode users (no `workosId`, the pre-accounts sign-in)
 * keep working without an identity.
 */
export async function canAccessUser(
  ctx: Ctx,
  user: Doc<"users"> | null,
): Promise<boolean> {
  if (!user) return false;
  if (!user.workosId) return true;
  const identity = await ctx.auth.getUserIdentity();
  return identity !== null && identity.subject === user.workosId;
}

export async function assertCanAccessUser(
  ctx: Ctx,
  userId: Id<"users">,
): Promise<Doc<"users">> {
  const user = await ctx.db.get("users", userId);
  if (!user) throw new Error("找不到这个用户");
  if (!(await canAccessUser(ctx, user))) {
    throw new Error("这是另一个账号的数据");
  }
  return user;
}

/** Returns the session row when it exists and the caller may see it, else null. */
export async function assertCanAccessSession(
  ctx: Ctx,
  sessionId: Id<"sessions">,
): Promise<Doc<"sessions"> | null> {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session) return null;
  if (session.userId) await assertCanAccessUser(ctx, session.userId);
  return session;
}

/**
 * Action-side check: actions cannot read the database directly, so the owning
 * user row is looked up through an internal query. The identity of the caller
 * is still available on `ctx.auth`.
 */
export async function assertCanAccessSessionFromAction(
  ctx: ActionCtx,
  session: Doc<"sessions"> | null,
): Promise<void> {
  if (!session?.userId) return;
  const user: Doc<"users"> | null = await ctx.runQuery(
    internal.users.getInternal,
    { userId: session.userId },
  );
  if (!user?.workosId) return;
  const identity = await ctx.auth.getUserIdentity();
  if (!identity || identity.subject !== user.workosId) {
    throw new Error("这是另一个账号的对话");
  }
}

/**
 * Action-side check for a user id passed as an argument (tts / voice): a
 * WorkOS-owned row may only be touched by its own identity; device-mode
 * users (no workosId) keep working without one.
 */
export async function assertCanAccessUserFromAction(
  ctx: ActionCtx,
  userId: Id<"users">,
): Promise<void> {
  const user: Doc<"users"> | null = await ctx.runQuery(
    internal.users.getInternal,
    { userId },
  );
  if (!user) throw new Error("找不到这个用户");
  if (!user.workosId) return;
  const identity = await ctx.auth.getUserIdentity();
  if (!identity || identity.subject !== user.workosId) {
    throw new Error("不能动另一个账号的数据");
  }
}
