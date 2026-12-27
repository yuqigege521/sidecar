// A scroll-triggered, once-per-load conversation film using prerecorded assets.
// No microphone, account memory, model, narration generated on demand, or live search.

import { useEffect, useId, useRef, useState } from "react";
import { getLang } from "../lib/i18n";
import "./demoShowcase.css";
import { PERSONA_PAL, type PersonaId } from "./personas";
import { Orb, PersonaIcon, MemoryIcon, SparkleIcon } from "./common";
import { agentLabel, audioPath, demoGapMs, demoText, demoUserLabel, type DemoScenario, type LocalText } from "./demoModel";
import rawScenarios from "./demoScenarios.json";

const SCENARIOS = rawScenarios as DemoScenario[];
type Phase = "idle" | "playing" | "gap" | "paused" | "blocked" | "finished";
type Snapshot = { sceneId: string; index: number; visibleCount: number; phase: Phase; clock: number };
type Control = Snapshot & {
  resumePhase: "playing" | "gap";
  epoch: number;
};
const INITIAL: Control = {
  sceneId: SCENARIOS[0].id, index: 0, visibleCount: 0, phase: "idle",
  clock: 0, resumePhase: "playing", epoch: 0,
};

export function DemoShowcase({ persona = "friend", className = "", onStart }: {
  persona?: PersonaId; className?: string; onStart?: () => void;
}) {
  const lang = getLang();
  const id = useId();
  const anchor = useRef<HTMLDivElement | null>(null);
  const feed = useRef<HTMLDivElement | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const startRef = useRef<(selected: DemoScenario) => void>(() => undefined);
  const control = useRef<Control>({ ...INITIAL });
  const [view, setView] = useState<Snapshot>({ ...INITIAL });
  const [error, setError] = useState<string | null>(null);

  function publish() {
    const current = control.current;
    setView({
      sceneId: current.sceneId, index: current.index,
      visibleCount: current.visibleCount, phase: current.phase, clock: current.clock,
    });
  }

  function clearGapTimer() {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
  }

  function afterClip(selected: DemoScenario, index: number) {
    if (index + 1 >= selected.steps.length) {
      control.current.phase = "finished";
      publish();
      return;
    }
    control.current.phase = "gap";
    publish();
    registerNextClip(selected, index);
  }

  // This native-media-only path is kept outside React's render functions. The
  // current epoch/scene/step prevents old media events advancing a new scene.
  function wireMedia(selected: DemoScenario, next: number, epoch: number) {
    const player = audio.current;
    if (!player) return;
    const matches = () => {
      const current = control.current;
      return current.epoch === epoch && current.sceneId === selected.id && current.index === next;
    };
    player.onplay = () => {
      if (!matches() || control.current.phase === "paused") return;
      publish();
    };
    player.onended = () => {
      if (!matches() || control.current.phase !== "playing") return;
      if (next + 1 >= selected.steps.length) {
        control.current.phase = "finished";
        publish();
        return;
      }
      afterClip(selected, next);
    };
    player.onerror = () => {
      if (!matches() || !["playing", "blocked"].includes(control.current.phase)) return;
      setError(lang === "en"
        ? "This audio is unavailable. The text demonstration will continue."
        : "这段音频暂时不可用，将用文字继续演示。");
      afterClip(selected, next);
    };
  }

  function startClip(selected: DemoScenario, next: number) {
    clearGapTimer();
    const current = control.current;
    const epoch = ++current.epoch;
    current.sceneId = selected.id;
    current.index = next;
    current.visibleCount = next + 1;
    current.phase = "playing";
    current.resumePhase = "playing";
    current.clock = Date.now();
    setError(null);
    publish();
    const player = audio.current;
    if (!player) return;
    wireMedia(selected, next, epoch);
    player.pause();
    player.src = audioPath(selected.id, next, lang);
    void player.play().catch((reason: { name?: string }) => {
      if (control.current.epoch !== epoch || reason.name === "AbortError" || control.current.phase === "paused") return;
      if (reason.name === "NotAllowedError") {
        // Scrolling is not a guaranteed sound permission. A blocked first clip
        // is explicit, not reported as playing or secretly muted.
        control.current.phase = "blocked";
        publish();
        return;
      }
      control.current.phase = "gap";
      setError(lang === "en"
        ? "This audio could not play. The text demonstration will continue."
        : "这段音频暂时没能播放，将用文字继续演示。");
      publish();
      if (player.error) player.dispatchEvent(new Event("error"));
      else afterClip(selected, next);
    });
  }

  function registerNextClip(selected: DemoScenario, previous: number) {
    clearGapTimer();
    if (control.current.phase !== "gap") return;
    const epoch = control.current.epoch;
    const step = selected.steps[previous + 1];
    if (!step) return;
    const delay = demoGapMs(step.who);
    timer.current = window.setTimeout(() => {
      if (control.current.epoch !== epoch || control.current.phase !== "gap") return;
      startClip(selected, previous + 1);
    }, delay);
  }

  function startScenario(selected: DemoScenario) {
    clearGapTimer();
    audio.current?.pause();
    startClip(selected, 0);
  }

  function pause() {
    const current = control.current;
    if (!["playing", "gap"].includes(current.phase)) return;
    current.resumePhase = current.phase === "gap" ? "gap" : "playing";
    current.phase = "paused";
    clearGapTimer();
    audio.current?.pause();
    publish();
  }

  function resume() {
    const current = control.current;
    if (!["paused", "blocked"].includes(current.phase)) return;
    const selected = SCENARIOS.find((item) => item.id === current.sceneId) ?? SCENARIOS[0];
    const epoch = current.epoch;
    current.phase = current.resumePhase;
    setError(null);
    publish();
    if (current.phase === "gap") {
      registerNextClip(selected, current.index);
      return;
    }
    void audio.current?.play().catch((reason: { name?: string }) => {
      if (current.epoch !== epoch || reason.name === "AbortError" || current.phase === "paused") return;
      if (reason.name === "NotAllowedError") {
        current.phase = "blocked";
        publish();
      } else {
        setError(lang === "en" ? "Audio unavailable; continuing with the text." : "音频不可用，将用文字继续演示。");
        afterClip(selected, current.index);
      }
    });
  }

  useEffect(() => {
    startRef.current = startScenario;
  });

  useEffect(() => {
    const node = anchor.current;
    const controller = control.current;
    const player = audio.current;
    const clearTimer = clearGapTimer;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && controller.visibleCount === 0) {
        startRef.current(SCENARIOS[0]);
        observer.disconnect();
      }
    }, { threshold: 0.2 });
    observer.observe(node);
    return () => {
      observer.disconnect();
      controller.epoch += 1;
      clearTimer();
      if (player) {
        player.onplay = null;
        player.onended = null;
        player.onerror = null;
        player.pause();
      }
    };
  }, []);

  useEffect(() => {
    const node = feed.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [view.visibleCount, view.phase]);

  const scenario = SCENARIOS.find((item) => item.id === view.sceneId) ?? SCENARIOS[0];
  const m = (text: LocalText) => text[lang];
  const previous = scenario.steps[view.index];
  const next = previous && view.phase === "gap" ? scenario.steps[view.index + 1] : undefined;
  const transcriptId = `${id}-transcript`;

  return (
    <section id="demo-showcase" className={`w-full text-left ${className}`} aria-labelledby={`${id}-title`}
      data-scene={scenario.id} data-step={view.index} data-phase={view.phase}
      data-visible-count={view.visibleCount} data-playing={view.phase === "playing" ? "true" : "false"}>
      <p className="eyebrow">{lang === "en" ? "Demo · a companion who remembers" : "Demo · 会记得，也会去查"}</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
        <h2 id={`${id}-title`} className="display text-xl sm:text-2xl">{lang === "en" ? "Scroll down. Watch a friendship unfold." : "往下滑，看它和你说几句"}</h2>
        <span className="rounded-full border border-[#ddd6ca] bg-white/70 px-2.5 py-1 text-[10px] text-[#6b6e76]">{lang === "en" ? "Prerecorded voices" : "预录制示例语音"}</span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[#777268]">{lang === "en"
        ? "A short conversation starts as it enters view, and continues on its own. Refresh to watch from the beginning."
        : "滑到这儿，对话会自己开始、一句一句继续。每次打开页面演一轮，刷新后从头再来。"}</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-3" role="group" aria-label={lang === "en" ? "Choose a demo scenario" : "选择一个示例场景"}>
        {SCENARIOS.map((item) => (
          <button type="button" key={item.id} data-scene-id={item.id} aria-pressed={item.id === scenario.id}
            onClick={() => startScenario(item)}
            className={`h-full rounded-2xl border p-3 text-left transition hover:border-[#8e7db0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700 ${item.id === scenario.id ? "border-violet-300 bg-violet-50" : "border-[#e3ddd2] bg-white/65"}`}>
            <span className="block text-[13px] font-semibold text-[#27232f]">{m(item.title)}</span>
            <span className="mt-1 block text-[11px] text-[#817a70]">{m(item.summary)}</span>
          </button>
        ))}
      </div>
      <div ref={anchor} className="mt-3 min-h-72">
        {view.visibleCount === 0 ? (
          <div className="grid h-72 place-content-center rounded-3xl border border-dashed border-violet-200 bg-violet-50/40 p-6 text-center text-sm text-violet-800/70">
            <span aria-hidden="true" className="mb-3 block text-2xl">···</span>
            {lang === "en" ? "The chat will open here." : "聊到这里，聊天框就会出现。"}
          </div>
        ) : (
          <div data-demo-reveal className="demo-chat card flex max-h-[33rem] flex-col overflow-hidden rounded-3xl">
            <div className="flex items-center justify-between border-b border-[#eee7dc] px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold"><Orb size={25} pal={PERSONA_PAL[persona]}><PersonaIcon id={persona} size={13} /></Orb>{agentLabel(lang)}</div>
              <span className="text-[11px] text-[#817a70]">{view.phase === "finished" ? (lang === "en" ? "This round is complete" : "这一轮结束了") : `${Math.min(view.visibleCount, scenario.steps.length)} / ${scenario.steps.length}`}</span>
            </div>
            <div ref={feed} className="flex-1 space-y-3 overflow-y-auto p-4" aria-busy={view.phase === "gap"}>
              {scenario.steps.slice(0, view.visibleCount).map((step, index) => (
                <div key={`${scenario.id}-${index}`} data-demo-message data-line-index={index}
                  className={`flex ${step.who === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 sm:max-w-[84%] ${step.who === "user" ? "bg-[#28242e] text-white" : "border border-[#e9e1d5] bg-white/80"}`}>
                    <span className={`mb-1 block text-[10px] ${step.who === "user" ? "text-white/70" : "text-[#817a70]"}`}>{step.who === "agent" ? agentLabel(lang) : demoUserLabel(lang)}</span>
                    <p className="whitespace-pre-wrap break-words text-[14px] leading-6">{m(step.text)}</p>
                    {step.tags && <div className="mt-2 flex flex-wrap gap-1.5">{step.tags.map((tag) => (
                      <span key={`${tag.kind}-${m(tag.text)}`} className="inline-flex items-center gap-1 rounded-full border border-[#e3ddd2] bg-[#fbf8f1] px-2 py-1 text-[10px] text-[#60534a]">
                        {tag.kind === "memory" ? <MemoryIcon size={11} color="currentColor" /> : <SparkleIcon size={11} color="currentColor" />}
                        {demoText(m(tag.text), lang, new Date(view.clock))}
                      </span>
                    ))}</div>}
                    {step.source && <div className="mt-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2">
                      <a href={step.source.url} target="_blank" rel="noreferrer" className="text-xs font-medium text-sky-800 underline decoration-sky-300 underline-offset-2">{m(step.source.label)} ↗</a>
                      <p className="mt-1 text-[11px] text-sky-800">{m(step.source.note)}</p>
                    </div>}
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-[#eee7dc] px-4 py-3">
              {view.phase === "gap" && next && (
                <div className="mb-3" role="status">
                  <div className="mb-1.5 flex items-center gap-2 text-[11px] text-[#817a70]"><span data-demo-typing aria-hidden="true">•••</span>{next.who === "user" ? (lang === "en" ? "The example user is replying…" : "示例用户正在回复…") : (lang === "en" ? "Your companion is replying…" : "搭子正在回复…")}</div>
                  <div className="h-1 overflow-hidden rounded-full bg-violet-100" aria-hidden="true"><div data-demo-loading key={`${scenario.id}-${view.index}-${view.clock}`} className={`h-1 rounded-full bg-violet-400 ${next.who === "user" ? "demo-gap-user" : "demo-gap-agent"}`} /></div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {["playing", "gap"].includes(view.phase) && <button type="button" data-demo-control className="btn-line px-4 py-1.5 text-xs" onClick={pause}>{lang === "en" ? "Pause" : "暂停一下"}</button>}
                {["paused", "blocked"].includes(view.phase) && <button type="button" data-demo-control className="btn-dark px-4 py-1.5 text-xs" onClick={resume}>{view.phase === "blocked" ? (lang === "en" ? "Enable sound & auto-play" : "开启声音，自动播放 ↗") : (lang === "en" ? "Continue" : "继续播放")}</button>}
                {view.phase === "finished" && <button type="button" className="btn-line px-4 py-1.5 text-xs" onClick={() => startScenario(scenario)}>{lang === "en" ? "Play this example again" : "再演一遍"}</button>}
                <span className="text-[10px] leading-4 text-[#777268]">{view.phase === "finished" ? (lang === "en" ? "Refresh for a fresh introduction." : "刷新页面，从头认识一下。") : view.phase === "blocked" ? (lang === "en" ? "One click unlocks the whole automatic sequence, not just one line." : "浏览器需要一次互动，之后整轮会自动接续。") : (lang === "en" ? "Plays through on its own. No microphone needed." : "自动演完这一轮，不调用你的麦克风。")}</span>
              </div>
              {error && <p role="alert" className="mt-2 text-xs text-amber-800">{error}</p>}
            </div>
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <details id={transcriptId} className="max-w-full rounded-xl border border-[#e8e1d7] bg-white/60 px-3 py-2">
          <summary className="cursor-pointer text-xs text-[#6b6e76]">{lang === "en" ? "Full transcript (no audio required)" : "看完整文字稿（不需要播放声音）"}</summary>
          <ol className="mt-3 space-y-3 text-xs leading-6">{scenario.steps.map((step, index) => <li key={index} className={step.who === "user" ? "text-right" : ""}><span className="mr-2 font-medium text-[#6b6e76]">{step.who === "agent" ? agentLabel(lang) : demoUserLabel(lang)}</span>{m(step.text)}</li>)}</ol>
        </details>
        <p className="max-w-md text-[10px] leading-4 text-[#777168]">{lang === "en" ? "Scripted roles and memories, synthesized voices. Reference links are real. Refreshing, not scrolling away, starts over." : "预录合成示例，不使用你本人的声音或真实记忆。资料来源明确标注；滚走后不重来，刷新才开始。"}</p>
      </div>
      {view.phase === "finished" && onStart && <div className="mt-4 rounded-3xl border border-violet-200 bg-violet-50/70 p-4">
        <h3 className="text-sm font-semibold text-violet-950">{lang === "en" ? "Now it's your turn" : "接下来，换成你来说"}</h3>
        <ol className="mt-2 space-y-1 text-xs leading-6 text-violet-900/75"><li>1. {lang === "en" ? "Sign in or try with a nickname" : "先登录，或填个称呼试用"}</li><li>2. {lang === "en" ? "Pick your companion" : "选一个喜欢的搭子"}</li><li>3. {lang === "en" ? "Allow the microphone and start talking" : "允许使用麦克风，开始说你想说的"}</li></ol>
        <button type="button" className="btn-dark mt-3 px-5 py-2 text-xs" onClick={() => { audio.current?.pause(); onStart(); }}>{lang === "en" ? "Try a real conversation →" : "去试试真实对话 →"}</button>
      </div>}
      <audio ref={audio} preload="none" src={audioPath(SCENARIOS[0].id, 0, lang)} aria-label={lang === "en" ? "Prerecorded example narration" : "预录制的示例对话音频"} className="sr-only" tabIndex={-1} />
    </section>
  );
}
