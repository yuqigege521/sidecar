import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

/**
 * Book a server-side failure (a failed LLM call, web search, …) into the
 * error log shown in the personal center. Fails soft: logging an error must
 * never break the thing that failed.
 */
export async function reportServerError(
  ctx: ActionCtx,
  args: {
    userId?: Id<"users"> | null;
    sessionId?: Id<"sessions"> | null;
    where: string;
    error: unknown;
  },
): Promise<void> {
  try {
    let parsed: string | undefined;
    try {
      parsed = JSON.stringify(args.error);
    } catch {
      parsed = undefined;
    }
    const message =
      args.error instanceof Error
        ? args.error.message
        : typeof args.error === "object" &&
            args.error !== null &&
            "message" in args.error &&
            typeof args.error.message === "string"
          ? args.error.message
          : typeof args.error === "string" || typeof args.error === "number" ||
              typeof args.error === "boolean"
            ? String(args.error)
            : (parsed ?? "unknown error");
    await ctx.runMutation(internal.errors.recordServerError, {
      ...(args.userId ? { userId: args.userId } : {}),
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      where: args.where,
      message: message.slice(0, 500),
    });
  } catch {
    // the error log is best-effort
  }
}
