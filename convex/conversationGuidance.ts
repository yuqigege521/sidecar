/** Internal turn shape: visual intent is a user request, not a fact about pixels. */
export type ConversationMode = "visual" | "companionship" | "general";

const PERSONAL_RECALL = /记得|以前.{0,10}(?:说|讲)|我的(?:名字|生日|喜好|爱好|兴趣|工作)|关于我|记忆|\bremember\b|\babout\s+me\b|\bmy\s+name\b/i;

export function wantsPersonalRecall(text: string): boolean {
  return PERSONAL_RECALL.test(text);
}

export function conversationMode(text: string, visualIntent: boolean): ConversationMode {
  if (visualIntent) return "visual";
  if (wantsPersonalRecall(text)) return "general";
  const value = text.trim();
  if (/无聊|没意思|没劲|陪我(?:聊|说)?|随便聊|^哼[。．.!！?？]*$/i.test(value)
    || /\b(?:bored|just chat|keep me company)\b/i.test(value)
    || /^(?:唉|哎|哦|噢|哈|嗯|啊|啦|呀|。|,|，)+$/.test(value)) return "companionship";
  return "general";
}

const GENERIC_WORDS = new Set([
  "用户", "朋友", "一个", "这个", "那个", "这些", "那些", "什么", "怎么",
  "怎么办", "最近", "之前", "现在", "游戏", "屏幕", "截图", "画面", "聊天",
  "喜欢", "偏好", "正在", "无聊", "没劲", "干嘛", "user", "current", "currently", "playing", "game",
  "what", "where", "when", "why", "how", "this", "that",
]);

/** Keep subject-bearing words, not every pronoun or screen-related word. */
function topicTerms(value: string): string[] {
  const out: string[] = [];
  for (const part of (value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])) {
    // Continuous Chinese text needs limited fragments; Latin words/names can
    // remain whole. Generic bigrams such as "游戏" never qualify by themselves.
    const terms = [...new Set([part, ...(part.length > 3
      ? Array.from({ length: part.length - 1 }, (_, i) => part.slice(i, i + 2))
      : [])])];
    for (const term of terms) {
      if (term.length > 1 && !GENERIC_WORDS.has(term)) out.push(term);
    }
  }
  return [...new Set(out)];
}

export function shouldLookUpProfile(text: string, mode: ConversationMode): boolean {
  if (mode === "companionship") return false;
  return topicTerms(text).length > 0 || mode === "visual";
}

/**
 * Filter the always-on profile before it reaches the model. Short topical terms
 * are enough for names/games/errors; skip the generic filler that would make
 * almost every memory look relevant. Nothing is deleted here.
 */
export function selectRelevantMemories(lines: string[], text: string, limit = 8): string[] {
  const query = text.toLocaleLowerCase();
  const terms = topicTerms(text);
  const explicit = wantsPersonalRecall(text);
  return lines.filter((raw) => {
    const line = raw.toLocaleLowerCase();
    return terms.some((term) => line.includes(term)) || (explicit && line.length > 0 && query.length > 0);
  }).slice(0, limit);
}

/** A pacing cue for ordinary replies; the existing screen instruction stays separate. */
export function replyPacingGuidance(mode: ConversationMode, recentQuestionCount: number): string {
  if (mode === "visual") return "";
  const company = mode === "companionship"
    ? "用户是在闲聊或寻求陪伴。先接住他的感受和这句话，可以接话、给一点轻松的建议，别先盘问、别硬拉去聊屏幕或旧话题。"
    : "顺着用户当前的话题回应，不用每次都找一个新东西来发问。";
  const pacing = recentQuestionCount >= 2
    ? "你最近两条回答都提过问题：本次不要再发问，先回应或提供内容。"
    : recentQuestionCount === 1
      ? "上一条已经提问了：先回答当前这句话，不要重复相同的问题；没有必要的澄清就不要再问。"
      : "问题最多一个，而且要有必要；不要机械地问刚才提过的事或'在干嘛'。";
  return `（${company}${pacing}没有新的相关依据，不要把旧记忆或早前画面当成当下的事实。）`;
}
