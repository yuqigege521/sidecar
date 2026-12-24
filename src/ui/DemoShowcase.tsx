// The scripted landing-page demo: a Friday-evening snippet played back with
// the same bubbles and chips as the real feed.

import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { PERSONA_PAL, type PersonaId } from "./personas";
import {
  Orb,
  PersonaIcon,
  SparkleIcon,
  MemoryIcon,
} from "./common";

export type DemoBeat =
  | { who: "user"; text: string }
  | {
      who: "agent";
      kind: "remark" | "proactive" | "reply";
      text: string;
      activity?: string;
      score?: string;
      tags?: string[];
      intent?: "ask" | "note" | "hint";
    };

// A short scripted moment for the home page: an evening of gaming where the
// friend notices what's on screen, checks in about an exam it remembers, and
// looks something up after you say you're nervous.
const DEMO_BEATS: DemoBeat[] = [
  {
    who: "agent",
    kind: "remark",
    activity: t("在玩《英雄联盟》"),
    intent: "ask",
    text: t("12 杀 3 死了，这波发育挺肥啊——刚才你为啥先交闪现去追他？"),
  },
  { who: "user", text: t("怕他跑了哈哈，结果被反杀") },
  {
    who: "agent",
    kind: "remark",
    intent: "hint",
    text: t("下次留个位移再追，他敢回头你就赚了。"),
  },
  {
    who: "agent",
    kind: "proactive",
    text: t("对了，你上次说下周要考科三——练得怎么样了？"),
  },
  { who: "user", text: t("有点紧张，周三就考了") },
  {
    who: "agent",
    kind: "reply",
    tags: [t("联网")],
    text: t("紧张正常。我刚帮你查了，周三上午考场人不算多，早点去。要不要我把灯光模拟的要点念给你听？"),
  },
];

const DEMO_MEMORIES = [
  {
    kind: t("偏好"),
    text: t("喜欢玩《英雄联盟》"),
    color: "border-violet-200 bg-violet-50 text-violet-700",
  },
  {
    kind: t("事件"),
    text: t("下周三考驾照科目三"),
    color: "border-amber-200 bg-amber-50 text-amber-800",
  },
];

/** True once the element has entered the viewport (stays true afterwards). */
export function useSeenOnce(ref: React.RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

/**
 * The demo transcript on the home page. Uses the same bubble/chip styles as
 * the real chat feed so it reads as part of the product, not an ad.
 */
export function DemoShowcase({
  persona = "friend",
  className = "",
}: {
  persona?: PersonaId;
  className?: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const seen = useSeenOnce(ref);
  const [play, setPlay] = useState(0);
  // Shown statically at first; once in view (or when “再看一遍” is pressed)
  // the lines replay one after another with a small stagger.
  const replay = seen || play > 0;
  const chip =
    "rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b6e76]";
  return (
    <section
      ref={ref}
      className={`w-full text-left ${className}`}
      aria-label={t("演示：它平时怎么陪你")}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{t("Demo · 一个周五晚上的片段")}</p>
          <h2 className="display mt-2 text-xl sm:text-2xl">
            {t("它平时大概是这样陪你的")}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setPlay((n) => n + 1)}
          className="btn-line shrink-0 px-3.5 py-1.5 text-xs"
        >
          {t("再看一遍")}
        </button>
      </div>
      <div className="card mt-4 p-5 sm:p-6">
        <div
          key={`${play}-${replay ? "on" : "off"}`}
          className="flex flex-col gap-3.5"
        >
          {DEMO_BEATS.map((beat, index) => {
            const anim = replay ? "anim-rise " : "";
            const style = replay
              ? { animationDelay: `${index * 520}ms` }
              : undefined;
            if (beat.who === "user") {
              return (
                <div
                  key={index}
                  className={`${anim}flex justify-end`}
                  style={style}
                >
                  <div className="max-w-[85%] rounded-3xl rounded-br-lg bg-[#101114] px-4 py-2.5 text-sm leading-relaxed text-white">
                    {beat.text}
                  </div>
                </div>
              );
            }
            const isProactive = beat.kind === "proactive";
            return (
              <div
                key={index}
                className={`${anim}flex gap-2.5`}
                style={style}
              >
                <div className="mt-0.5 shrink-0">
                  <Orb size={30} pal={PERSONA_PAL[persona]}>
                    <PersonaIcon id={persona} size={15} />
                  </Orb>
                </div>
                <div
                  className={`min-w-0 flex-1 rounded-3xl rounded-tl-lg border px-4 py-2.5 text-sm ${
                    isProactive
                      ? "border-violet-300/70 bg-violet-50 text-violet-950"
                      : "border-[#e7e2d8] bg-white text-[#101114]"
                  }`}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    {beat.activity && (
                      <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
                        {t("它看出你在：{0}", beat.activity)}
                      </span>
                    )}
                    {isProactive && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700">
                        <SparkleIcon size={10} />
                        {t("主动搭话")}
                      </span>
                    )}
                    {beat.kind === "reply" && <span className={chip}>{t("接话")}</span>}
                    {beat.intent === "ask" && (
                      <span className="rounded-full border border-sky-300 bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                        {t("提问")}
                      </span>
                    )}
                    {beat.intent === "hint" && (
                      <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {t("提示")}
                      </span>
                    )}
                    {beat.score && (
                      <span className="mono rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {t("打分 {0}", beat.score)}
                      </span>
                    )}
                    {beat.tags?.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-[#f1ede5] px-2 py-0.5 text-[10px] text-[#6b6e76]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                    {beat.text}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#ece7dd] pt-4">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#8a867c]">
            <MemoryIcon size={13} />
            {t("它记得的你")}
          </span>
          {DEMO_MEMORIES.map((memory) => (
            <span
              key={memory.text}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] ${memory.color}`}
            >
              <span className="text-[10px] font-semibold">{memory.kind}</span>
              {memory.text}
            </span>
          ))}
          <span className="ml-auto text-[11px] text-[#9a958a]">
            {t("这些事都是聊天时自己记下的，也能让它忘掉")}
          </span>
        </div>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-[#9a958a]">
        {t("看屏搭话、好奇发问、主动聊起你的事、联网查资料、记住你——都是它自己决定的；它说的话会用语音念出来，你也可以按住直接跟它说。")}
      </p>
    </section>
  );
}

/* ---------- landing ---------- */
