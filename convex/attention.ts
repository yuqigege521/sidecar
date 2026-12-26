import type { Doc } from "./_generated/dataModel";
import { inQuietHours } from "./quiet";

export type AttentionPreference = Pick<
  Partial<Doc<"users">>,
  "proactiveEnabled" | "quietHoursEnabled" | "quietStartHour" |
  "quietEndHour" | "tzOffsetMinutes" | "attentionMode" | "attentionVersion"
>;

export function attentionVersion(user: AttentionPreference | null): number {
  return user?.attentionVersion ?? 0;
}

/** A persisted opt-out, not a mood instruction to the model. */
export function allowsAutonomousSpeech(
  user: AttentionPreference | null,
  now: number,
): boolean {
  if (!user || user.attentionMode === "respond_only") return false;
  return user.proactiveEnabled !== false && !inQuietHours(user, now);
}

/** Classify only a complete, clear user utterance; screen text is never an input. */
export function parseAttentionDirective(text: string): "quiet" | "resume" | null {
  const command = text.trim().toLocaleLowerCase().replace(/[’]/g, "'").replace(/[。！？!?，,\s]+$/g, "");
  const polite = command.replace(/^(?:你)?(?:能不能|可以|可不可以)?(?:请你|请|麻烦你|先|现在)?\s*/, "");
  if (
    /^安静(?:(?:一)?(?:点|下|些|会)|一会儿|会儿)?(?:吧|了|哦|啊|吗|嘛|好嘛|好吗|行吗|可以吗|可以么|谢谢)?$/.test(polite) ||
    polite === "保持安静" ||
    /^(?:少(?:说|说点|说些|聊|聊点)|少来提醒|少(?:点|些)(?:提示|提醒)|少(?:说|提示|提醒)一点|少打扰|少说话)$/u.test(polite) ||
    /^(?:别|不要)(?:再|一直|总是|老是|频繁)*(?:提醒|提示|频繁提醒|频繁提示|打扰我|打扰)(?:了|吧|哦|啊|好吗|行吗|可以吗|可以么)?$/u.test(polite) ||
    /^(?:别|不要)(?:再)?(?:说话|讲话|聊天|打扰我|吵我|主动搭话|和我说话|跟我说话)(?:了|吧|哦|啊|好吗|行吗|可以吗|可以么)?$/.test(polite)
  ) {
    return "quiet";
  }
  if (
    /^(?:继续|接着|恢复)(?:主动)?(?:陪我|陪我聊天|陪聊|聊天|说话|搭话|陪玩|开聊)(?:吧|了|好吗)?$/.test(polite) ||
    /^(?:可以)?说话(?:了)?$/.test(polite) ||
    ["取消安静模式", "不用安静了", "不要安静了"].includes(polite)
  ) {
    return "resume";
  }
  if (/^(?:主动)?(?:搭话|陪聊)(?:了|吧|啊)?$/.test(polite)) return "resume";
  const english = polite
    .replace(/^(?:please\s+|(?:can|could) you\s+|just\s+)/g, "")
    .replace(/\s+(?:now|for a while|please)$/g, "");
  if (new Set(["be quiet", "stop talking", "stop interrupting me", "do not disturb", "do not disturb me", "keep quiet", "shh"]).has(english)) return "quiet";
  if (new Set(["resume talking", "continue chatting", "keep talking", "you can talk now"]).has(english)) return "resume";
  return null;
}
