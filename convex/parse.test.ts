import { describe, expect, it } from "vitest";
import {
  cleanNullableText,
  normalizeKind,
  parseChatOutput,
  parseRemark,
  countRecentAsks,
  partialJsonString,
  partialSearchDecision,
  sentencePrefix,
  toFocus,
  parseSummary,
  toScore,
  toTags,
  tryParseJson,
} from "./parse";

describe("tryParseJson", () => {
  it("parses plain JSON", () => {
    expect(tryParseJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("strips code fences and surrounding prose", () => {
    expect(tryParseJson('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(tryParseJson('好的，结果如下：{"a":3} 希望有帮助')).toEqual({ a: 3 });
  });

  it("returns null for non-JSON text", () => {
    expect(tryParseJson("就是一句话，没有花括号")).toBeNull();
    expect(tryParseJson("{broken json")).toBeNull();
  });
});

describe("toScore", () => {
  it("clamps numbers into 0..10", () => {
    expect(toScore(7.5)).toBe(7.5);
    expect(toScore(42)).toBe(10);
    expect(toScore(-3)).toBe(0);
  });

  it("extracts a number from strings", () => {
    expect(toScore("8/10")).toBe(8);
    expect(toScore("节目效果 6 分")).toBe(6);
    expect(toScore("没有分数")).toBeUndefined();
    expect(toScore(null)).toBeUndefined();
  });
});

describe("toTags", () => {
  it("keeps up to 3 clean tags from an array", () => {
    expect(toTags(["#改bug", " 开会 ", "", 5, "a", "b", "c"])).toEqual([
      "改bug",
      "开会",
      "a",
    ]);
  });

  it("splits a string on commas, Chinese commas and whitespace", () => {
    expect(toTags("#摸鱼, 开会、改bug 吃饭")).toEqual(["摸鱼", "开会", "改bug"]);
  });

  it("returns [] for other shapes", () => {
    expect(toTags(undefined)).toEqual([]);
    expect(toTags(12)).toEqual([]);
  });
});

describe("parseRemark", () => {
  it("reads JSON remarks with score and tags", () => {
    const parsed = parseRemark(
      '{"remark":"又一个报错","score":3,"tags":["改bug","端口冲突"]}',
    );
    expect(parsed).toEqual({
      remark: "又一个报错",
      score: 3,
      tags: ["改bug", "端口冲突"],
    });
  });

  it("accepts reply/text keys as the remark", () => {
    expect(parseRemark('{"reply":"收到"}').remark).toBe("收到");
    expect(parseRemark('{"text":"嗯"}').remark).toBe("嗯");
  });

  it("falls back to plain text when JSON is missing or invalid", () => {
    const parsed = parseRemark("就这么一句吐槽");
    expect(parsed.remark).toBe("就这么一句吐槽");
    expect(parsed.score).toBeUndefined();
    expect(parsed.tags).toEqual([]);
  });

  it("falls back when the remark is empty", () => {
    expect(parseRemark("   ").remark).toBe("（模型这次没说出话来）");
  });

  it("reads the recognized activity label and drops empty or null ones", () => {
    const withActivity = parseRemark(
      '{"remark":"这波操作可以","score":8,"tags":["操作"],"activity":"在玩《英雄联盟》"}',
    );
    expect(withActivity.activity).toBe("在玩《英雄联盟》");
    expect(withActivity.score).toBe(8);
    expect(parseRemark('{"remark":"嗯","activity":null}').activity).toBeUndefined();
    expect(parseRemark('{"remark":"嗯","activity":"  "}').activity).toBeUndefined();
    expect(parseRemark("纯文本没有活动字段").activity).toBeUndefined();
    // Long labels are clipped so they stay a chip, not a paragraph.
    expect(parseRemark(JSON.stringify({ remark: "x", activity: "长".repeat(80) })).activity).toHaveLength(40);
  });
});

describe("parseChatOutput", () => {
  it("parses a full reply object", () => {
    const out = parseChatOutput(
      JSON.stringify({
        reply: "考驾照加油",
        searchQuery: "最新 AI 新闻",
        memories: [
          { text: "用户下个月考驾照", kind: "event" },
          { text: "用户喜欢 AI", kind: "preference" },
          "用户爱玩游戏",
          { text: "", kind: "fact" },
        ],
        followUp: "驾照考得怎么样？",
      }),
    );
    expect(out.reply).toBe("考驾照加油");
    expect(out.searchQuery).toBe("最新 AI 新闻");
    expect(out.followUp).toBe("驾照考得怎么样？");
    expect(out.memories).toEqual([
      { text: "用户下个月考驾照", kind: "event" },
      { text: "用户喜欢 AI", kind: "preference" },
      { text: "用户爱玩游戏", kind: "fact" },
    ]);
  });

  it("treats null-ish values as null", () => {
    const out = parseChatOutput(
      '{"reply":"在","searchQuery":"null","followUp":null}',
    );
    expect(out.searchQuery).toBeNull();
    expect(out.followUp).toBeNull();
  });

  it("normalizes unknown memory kinds to fact", () => {
    const out = parseChatOutput(
      '{"reply":"嗯","memories":[{"text":"x","kind":"weird"}]}',
    );
    expect(out.memories).toEqual([{ text: "x", kind: "fact" }]);
  });

  it("caps memories at 5 and trims them to 200 chars", () => {
    const long = "长".repeat(300);
    const memories = Array.from({ length: 8 }, (_, i) => ({ text: `m${i} ${long}` }));
    const out = parseChatOutput(JSON.stringify({ reply: "好", memories }));
    expect(out.memories).toHaveLength(5);
    expect(out.memories[0].text.length).toBe(200);
  });

  it("falls back to plain text", () => {
    const out = parseChatOutput("纯文本回复");
    expect(out.reply).toBe("纯文本回复");
    expect(out.memories).toEqual([]);
    expect(out.searchQuery).toBeNull();
  });
});

describe("parseSummary", () => {
  it("formats a scorecard with bullets and advice", () => {
    const s = parseSummary(
      JSON.stringify({
        headline: "摸鱼大师",
        highlights: ["看了三屏报错", "没改一行代码"],
        advice: "先修端口冲突",
        overallScore: 6,
      }),
    );
    expect(s.text).toBe("摸鱼大师\n• 看了三屏报错\n• 没改一行代码\n建议：先修端口冲突");
    expect(s.score).toBe(6);
  });

  it("falls back to plain text", () => {
    expect(parseSummary("今天就到这").text).toBe("今天就到这");
    expect(parseSummary("").text).toBe("这场就这么结束了。");
  });
});

describe("small helpers", () => {
  it("normalizeKind and cleanNullableText", () => {
    expect(normalizeKind("event")).toBe("event");
    expect(normalizeKind("preference")).toBe("preference");
    expect(normalizeKind("nope")).toBe("fact");
    expect(cleanNullableText(" null ")).toBeNull();
    expect(cleanNullableText("  hello ")).toBe("hello");
    expect(cleanNullableText(3)).toBeNull();
  });
});

describe("toFocus", () => {
  it("reads a normalized box and rounds to 3 decimals", () => {
    expect(toFocus({ x: 0.12345, y: 0.5, w: 0.2, h: 0.333 })).toEqual({
      x: 0.123,
      y: 0.5,
      w: 0.2,
      h: 0.333,
    });
  });

  it("normalizes boxes the model gave in percent", () => {
    expect(toFocus({ x: 60, y: 20, w: 10, h: 8 })).toEqual({
      x: 0.6,
      y: 0.2,
      w: 0.1,
      h: 0.08,
    });
  });

  it("clamps to the image and keeps a minimum size", () => {
    const box = toFocus({ x: 0.98, y: -0.2, w: 0.5, h: 0.001 })!;
    expect(box.x).toBeLessThanOrEqual(0.95);
    expect(box.y).toBe(0);
    expect(box.x + box.w).toBeLessThanOrEqual(1);
    expect(box.h).toBeGreaterThanOrEqual(0.05);
  });

  it("drops anything that is not a full numeric box", () => {
    expect(toFocus(null)).toBeUndefined();
    expect(toFocus("0.5")).toBeUndefined();
    expect(toFocus({ x: 0.1, y: 0.2 })).toBeUndefined();
    expect(toFocus({ x: "0.1", y: 0.2, w: 0.1, h: 0.1 })).toBeUndefined();
    expect(toFocus({ x: NaN, y: 0.2, w: 0.1, h: 0.1 })).toBeUndefined();
  });
});

describe("parseRemark searchQuery + game", () => {
  it("reads a search query and a game name when present", () => {
    const parsed = parseRemark(
      '{"remark":"这个道具是干嘛的？","intent":"ask","game":"英雄联盟","searchQuery":"英雄联盟 挺进破坏者 作用"}',
    );
    expect(parsed.searchQuery).toBe("英雄联盟 挺进破坏者 作用");
    expect(parsed.game).toBe("英雄联盟");
    expect(parsed.intent).toBe("ask");
  });

  it("treats null / empty / junk as absent and clips the game name", () => {
    expect(parseRemark('{"remark":"嗯","searchQuery":null,"game":null}').searchQuery).toBeUndefined();
    expect(parseRemark('{"remark":"嗯","searchQuery":"null"}').searchQuery).toBeUndefined();
    expect(parseRemark('{"remark":"嗯","searchQuery":""}').game).toBeUndefined();
    const long = parseRemark(JSON.stringify({ remark: "嗯", game: "游".repeat(60) }));
    expect(long.game).toHaveLength(24);
    // skip responses can carry a game too? — normal remarks only is fine.
    expect(parseRemark("纯文本").searchQuery).toBeUndefined();
    expect(parseRemark("纯文本").game).toBeUndefined();
  });
});

describe("countRecentAsks", () => {
  const line = (role: string, text: string, intent?: string) => ({ role, text, intent });

  it("counts intent=ask and trailing question marks among the last agent lines", () => {
    expect(
      countRecentAsks([
        line("agent", "你现在在做什么？"), // ask by punctuation
        line("user", "在玩"),
        line("agent", "这个道具是干嘛的？", "ask"),
        line("agent", "这波不错。", "note"),
      ]),
    ).toBe(2);
  });

  it("only looks at the last `limit` agent lines and ignores user lines", () => {
    expect(
      countRecentAsks(
        [
          line("agent", "第一问？", "ask"),
          line("agent", "第二问？", "ask"),
          line("user", "你好吗？"),
          line("agent", "好的。"),
          line("agent", "嗯。"),
        ],
        3,
      ),
    ).toBe(1);
    expect(
      countRecentAsks(
        [
          line("agent", "一？", "ask"),
          line("agent", "二？", "ask"),
          line("agent", "三？", "ask"),
        ],
        2,
      ),
    ).toBe(2);
  });

  it("returns 0 for no remarks", () => {
    expect(countRecentAsks([])).toBe(0);
  });
});

describe("parseRemark intent", () => {
  it("reads ask / hint / note intents", () => {
    expect(
      parseRemark('{"remark":"你现在在做什么？","intent":"ask"}').intent,
    ).toBe("ask");
    expect(
      parseRemark('{"remark":"试试先别浪。","intent":"hint"}').intent,
    ).toBe("hint");
    expect(
      parseRemark('{"remark":"这波不错。","intent":"note"}').intent,
    ).toBe("note");
    // Trimmed and case-insensitive.
    expect(
      parseRemark('{"remark":"这波不错。","intent":"  ASK "}').intent,
    ).toBe("ask");
  });

  it("drops unknown or missing intents", () => {
    expect(parseRemark('{"remark":"嗯","intent":"roast"}').intent).toBeUndefined();
    expect(parseRemark('{"remark":"嗯","intent":null}').intent).toBeUndefined();
    expect(parseRemark('{"remark":"嗯"}').intent).toBeUndefined();
    expect(parseRemark("纯文本没有意图").intent).toBeUndefined();
  });
});

describe("parseRemark skip", () => {
  it("returns skip for {skip:true} and keeps the activity it worked out", () => {
    const plain = parseRemark('{"skip":true}');
    expect(plain.skip).toBe(true);
    expect(plain.remark).toBe("");
    expect(plain.score).toBeUndefined();
    const withActivity = parseRemark('{"skip":true,"activity":"在写代码"}');
    expect(withActivity.skip).toBe(true);
    expect(withActivity.activity).toBe("在写代码");
  });

  it("treats a null remark as skip too, but not a normal remark", () => {
    expect(parseRemark('{"remark":null,"activity":"在看视频"}').skip).toBe(true);
    expect(parseRemark('{"remark":"nice","score":7}').skip).toBeUndefined();
  });

  it("skip can come with a focus box", () => {
    const skipped = parseRemark(
      '{"skip":true,"focus":{"x":0.1,"y":0.2,"w":0.3,"h":0.1}}',
    );
    expect(skipped.skip).toBe(true);
    expect(skipped.focus).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.1 });
  });

  it("skipping is not confused with a plain-text fallback", () => {
    expect(parseRemark("这屏没啥好说的").skip).toBeUndefined();
  });
});

describe("parseRemark focus", () => {
  it("carries a focus box through parseRemark", () => {
    const parsed = parseRemark(
      JSON.stringify({
        remark: "看右上角那个报错",
        score: 4,
        tags: ["报错"],
        focus: { x: 0.7, y: 0.1, w: 0.2, h: 0.1 },
      }),
    );
    expect(parsed.focus).toEqual({ x: 0.7, y: 0.1, w: 0.2, h: 0.1 });
  });

  it("omits focus when it is null or absent", () => {
    expect(parseRemark('{"remark":"嗯","focus":null}').focus).toBeUndefined();
    expect(parseRemark('{"remark":"嗯"}').focus).toBeUndefined();
  });
});

describe("parseChatOutput focus", () => {
  it("carries a focus box for a reply that points at the screen", () => {
    const out = parseChatOutput(
      JSON.stringify({
        reply: "右边那个按钮点一下就好",
        searchQuery: null,
        memories: [],
        followUp: null,
        focus: { x: 0.72, y: 0.3, w: 0.1, h: 0.06 },
      }),
    );
    expect(out.focus).toEqual({ x: 0.72, y: 0.3, w: 0.1, h: 0.06 });
    expect(out.reply).toBe("右边那个按钮点一下就好");
  });

  it("omits focus when the model says null or gives junk", () => {
    expect(
      parseChatOutput(JSON.stringify({ reply: "嗯", focus: null })).focus,
    ).toBeUndefined();
    expect(
      parseChatOutput(JSON.stringify({ reply: "嗯", focus: { x: "a" } })).focus,
    ).toBeUndefined();
    expect(parseChatOutput("纯文本回复").focus).toBeUndefined();
  });
});

describe("streaming helpers", () => {
  it("partialSearchDecision: pending until the field arrives, then none/search", () => {
    expect(partialSearchDecision('{"re')).toBe("pending");
    expect(partialSearchDecision('{"searchQuery": n')).toBe("pending");
    expect(partialSearchDecision('{"searchQuery": null')).toBe("none");
    expect(partialSearchDecision('{"searchQuery": null, "reply":"x')).toBe("none");
    // A query that is still being typed is pending, not decided yet.
    expect(partialSearchDecision('{"searchQuery": "最新 AI')).toBe("pending");
    expect(partialSearchDecision('{"searchQuery": "最新 AI 新闻"')).toBe("search");
    // An explicit empty string or "null" string counts as no search.
    expect(partialSearchDecision('{"searchQuery": ""')).toBe("none");
    expect(partialSearchDecision('{"searchQuery":"null"')).toBe("none");
  });

  it("partialJsonString decodes the growing value of a key, escapes included", () => {
    expect(partialJsonString('{"reply":"你', "reply")).toBe("你");
    expect(partialJsonString('{"reply":"你好\\n世界', "reply")).toBe("你好\n世界");
    expect(partialJsonString('{"reply":"说\\"引号\\"了', "reply")).toBe('说"引号"了');
    // An escape cut off mid-stream doesn't throw: the prefix before it is used.
    expect(partialJsonString('{"reply":"abc\\', "reply")).toBe("abc");
    // A unicode escape still streaming through is skipped, not mangled.
    expect(partialJsonString('{"reply":"a\\u4f', "reply")).toBe("a");
    expect(partialJsonString('{"reply":"a\\u4f60"}', "reply")).toBe("a你");
    expect(partialJsonString('{"other":1}', "reply")).toBeNull();
    expect(partialJsonString('{"text":"x"}', "reply")).toBeNull();
  });

  it("sentencePrefix returns text up to the last full sentence", () => {
    expect(sentencePrefix("紧张正常。我刚帮你查了，周三上午")).toBe("紧张正常。");
    expect(sentencePrefix("紧张正常。我刚帮你查了，周三上午。要不要")).toBe(
      "紧张正常。我刚帮你查了，周三上午。",
    );
    expect(sentencePrefix("还在生成没有标点")).toBe("");
    expect(sentencePrefix("他说“先别浪。”然后")).toBe("他说“先别浪。”");
    expect(sentencePrefix("嗯……我想想")).toBe("嗯……");
    expect(sentencePrefix("Wait. Keep it at 3.5")).toBe("Wait. ");
    expect(sentencePrefix("")).toBe("");
    expect(sentencePrefix("好了。")).toBe("好了。");
  });
});
