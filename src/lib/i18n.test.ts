import { describe, expect, it } from "vitest";
import {
  LANGUAGES,
  LANGUAGE_STORAGE_KEY,
  langTag,
  loadLang,
  loadPreferredLang,
  languageFromTags,
  localizeServerError,
  translate,
} from "./i18n";

describe("translate", () => {
  it("returns the Chinese source as-is for zh", () => {
    expect(translate("zh", "老友")).toBe("老友");
    expect(translate("zh", "抓屏失败：{0}", "x")).toBe("抓屏失败：x");
  });

  it("uses the English dictionary for en", () => {
    expect(translate("en", "老友")).toBe("Buddy");
    expect(translate("en", "抓屏失败：{0}", "boom")).toBe(
      "Screen capture failed: boom",
    );
  });

  it("fills {0} {1} placeholders and leaves unknown ones alone", () => {
    expect(translate("en", "最近 1 小时 {0} / {1} 次", 3, 120)).toBe(
      "Last hour 3 / 120",
    );
    expect(translate("zh", "（{0}）Close friend", 2)).toBe("（2）Close friend");
    expect(translate("en", "只有 {0} 和 {1}", "a")).toBe("只有 a 和 {1}");
  });

  it("uses Close friend as the product name in either language", () => {
    expect(translate("en", "Close friend")).toBe("Close friend");
    expect(translate("zh", "Close friend")).toBe("Close friend");
    expect(translate("en", "Close friend — 看得见你屏幕的语音搭子")).toBe("Close friend — a voice companion that sees your screen");
    expect(translate("en", "（{0}）Close friend", 4)).toBe("(4) Close friend");
  });

  it("falls back to the Chinese text when a key has no translation", () => {
    expect(translate("en", "还没有翻译的一句话")).toBe("还没有翻译的一句话");
  });

  it("Chinese template with placeholders still fills them in", () => {
    expect(translate("zh", "模型调用 {0} 次", 5)).toBe("模型调用 5 次");
  });
});

describe("loadLang / langTag / LANGUAGES", () => {
  const store = (value: string | null) => ({
    getItem: (key: string) => (key === LANGUAGE_STORAGE_KEY ? value : null),
  });

  it("defaults to zh and accepts en", () => {
    expect(loadLang(store(null))).toBe("zh");
    expect(loadLang(store("en"))).toBe("en");
    expect(loadLang(store("zh"))).toBe("zh");
    expect(loadLang(store("fr"))).toBe("zh");
    expect(loadLang(null)).toBe("zh");
  });

  it("selects an available interface language before the user chooses", () => {
    expect(loadPreferredLang(store(null), ["en-GB"])).toBe("en");
    expect(loadPreferredLang(store(null), ["zh-CN"])).toBe("zh");
    expect(loadPreferredLang(store(null), ["zh-Hant-TW"])).toBe("zh");
    expect(loadPreferredLang(store(null), ["fr-FR", "zh-HK"])).toBe("zh");
    expect(loadPreferredLang(store(null), ["fr-FR"])).toBe("en");
    expect(loadPreferredLang(store(null), ["fr-FR", "en-US", "zh"])).toBe("en");
    expect(loadPreferredLang(null, [])).toBe("zh");
  });

  it("never overrides a saved language with browser or OS preferences", () => {
    expect(loadPreferredLang(store("zh"), ["en-US"])).toBe("zh");
    expect(loadPreferredLang(store("en"), ["zh-CN"])).toBe("en");
    expect(loadPreferredLang(store("fr"), ["zh-CN"])).toBe("zh");
    expect(languageFromTags(["ja-JP"])).toBe("en");
    expect(languageFromTags([])).toBe("zh");
  });

  it("maps to BCP-47 tags", () => {
    expect(langTag("zh")).toBe("zh-CN");
    expect(langTag("en")).toBe("en");
  });

  it("lists both languages", () => {
    expect(LANGUAGES.map((l) => l.id)).toEqual(["zh", "en"]);
  });
});

describe("localizeServerError", () => {
  it("is a no-op in zh", () => {
    expect(localizeServerError("操作太频繁了，5 秒后再试", "zh")).toBe(
      "操作太频繁了，5 秒后再试",
    );
  });

  it("rewrites known server errors in en and leaves others untouched", () => {
    expect(localizeServerError("操作太频繁了，5 秒后再试", "en")).toBe(
      "Too fast — try again in 5s",
    );
    expect(localizeServerError("找不到这场会话", "en")).toBe("Session not found");
    expect(localizeServerError("找不到这场会话。", "en")).toBe("Session not found");
    expect(localizeServerError("something else entirely", "en")).toBe(
      "something else entirely",
    );
  });

  it("covers the other server-side errors the deployment can throw", () => {
    const cases: Array<[string, string]> = [
      ["这场已经结束了", "This session has ended"],
      ["找不到这个用户", "User not found"],
      ["这是另一个账号的数据", "That belongs to another account"],
      ["这是另一个账号的对话", "That conversation belongs to another account"],
      ["先登录再让它找话题", "Sign in first so it can find a topic"],
      ["还没有可以重答的话", "Nothing to re-answer yet"],
      ["没有听到内容", "Nothing was heard"],
      ["找不到这条记忆", "Memory not found"],
      ["记忆不能为空", "A memory can't be empty"],
      ["标题不能为空", "Title can't be empty"],
      ["内容不能为空", "Content can't be empty"],
      ["没有可朗读的文字", "Nothing to read aloud"],
      ["找不到截图", "Screenshot not found"],
      ["缺少设备标识", "Missing device id"],
      ["请先登录", "Please sign in first"],
      ["称呼不能为空", "Name can't be empty"],
      ["找不到这段录音", "Recording not found"],
      ["这段录音是空的", "The recording is empty"],
      ["AssemblyAI 没有返回 token", "AssemblyAI didn't return a token"],
      ["AssemblyAI 转写失败：bad audio", "AssemblyAI transcription failed: bad audio"],
      ["AssemblyAI 转写超时，再试一次吧", "AssemblyAI transcription timed out — try again"],
    ];
    for (const [zh, en] of cases) {
      expect(localizeServerError(zh, "en")).toBe(en);
      // zh never changes anything
      expect(localizeServerError(zh, "zh")).toBe(zh);
    }
    // no Chinese characters sneak through in the English output
    for (const [zh] of cases) {
      expect(/[\u4e00-\u9fff]/.test(localizeServerError(zh, "en"))).toBe(false);
    }
  });
});
