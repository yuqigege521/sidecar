// Pre-recorded, scripted demo. It deliberately does not call the user's
// microphone, memories, model or search APIs. Only its public WAV files and the
// visitor's local clock are used.

import { useEffect, useId, useRef, useState } from "react";
import { getLang } from "../lib/i18n";

import { PERSONA_PAL, type PersonaId } from "./personas";
import { Orb, PersonaIcon, MemoryIcon, SparkleIcon } from "./common";
import {
  agentLabel,
  audioPath,
  demoText,
  demoUserLabel,
  type DemoScenario,
  type LocalText,
} from "./demoModel";
import rawScenarios from "./demoScenarios.json";

const SCENARIOS = rawScenarios as DemoScenario[];

export function DemoShowcase({
  persona = "friend",
  className = "",
  onStart,
}: {
  persona?: PersonaId;
  className?: string;
  onStart?: () => void;
}) {
  const lang = getLang();
  const audio = useRef<HTMLAudioElement | null>(null);
  const transcript = useRef<HTMLDetailsElement | null>(null);
  const request = useRef(0);
  const clip = useRef({ sceneId: SCENARIOS[0].id, step: 0, lang: getLang() });
  const [initialUrl] = useState(() => audioPath(SCENARIOS[0].id, 0, getLang()));
  const [scenarioId, setScenarioId] = useState(SCENARIOS[0].id);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const m = (text: LocalText) => text[lang];
  const scenario = SCENARIOS.find((item) => item.id === scenarioId) ?? SCENARIOS[0];
  const step = scenario.steps[index];

  useEffect(() => {
    return () => { request.current += 1; };
  }, []);

  function playStep(next: number, chosen = scenario) {
    const player = audio.current;
    if (!player) return;
    const ticket = ++request.current;
    clip.current = { sceneId: chosen.id, step: next, lang };
    setScenarioId(chosen.id);
    setIndex(next);
    setFinished(false);
    setError(null);
    // This method is invoked only from a real button gesture (or the native
    // audio control), never from an IntersectionObserver, timer or page load.
    player.pause();
    player.src = audioPath(chosen.id, next, lang);
    void player.play().catch((reason: { name?: string }) => {
      if (request.current !== ticket || reason.name === "AbortError") return;
      setPlaying(false);
      setError(lang === "en"
        ? "This recording couldn't play. Try again, or read the full transcript below."
        : "这段音频暂时没能播放。可以重试，或看下面的完整文字稿。");
    });
  }

  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    player.onplay = () => {
      const selected = clip.current;
      const expected = audioPath(selected.sceneId, selected.step, selected.lang);
      if (!player.currentSrc.endsWith(expected)) {
        player.src = expected;
        void player.play().catch(() => setPlaying(false));
      }
      setPlaying(true);
      setError(null);
    };
    player.onpause = () => setPlaying(false);
    player.onended = () => {
      const selected = clip.current;
      const chosen = SCENARIOS.find((item) => item.id === selected.sceneId);
      if (!chosen || !player.currentSrc.endsWith(audioPath(selected.sceneId, selected.step, selected.lang))) return;
      const next = selected.step + 1 < chosen.steps.length ? selected.step + 1 : selected.step;
      clip.current = { ...selected, step: next };
      setIndex(next);
      setPlaying(false);
      if (next + 1 === chosen.steps.length && selected.step === next) setFinished(true);
    };
    player.onerror = () => {
      setPlaying(false);
      setError(getLang() === "en"
        ? "The audio is unavailable. The full transcript is available below."
        : "音频暂时不可用，完整文字稿在下方。");
    };
    return () => {
      player.onplay = null;
      player.onpause = null;
      player.onended = null;
      player.onerror = null;
      player.pause();
    };
  }, []);

  const who = step.who === "agent" ? agentLabel(lang) : demoUserLabel(lang);
  const transcriptId = `${id}-transcript`;

  return (
    <section
      id="demo-showcase"
      className={`w-full text-left ${className}`}
      aria-labelledby={`${id}-title`}
      data-scene={scenario.id}
      data-step={index}
      data-playing={playing ? "true" : "false"}
    >
      <p className="eyebrow">{lang === "en" ? "Demo · a companion who remembers" : "Demo · 会记得，也会去查"}</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
        <h2 id={`${id}-title`} className="display text-xl sm:text-2xl">
          {lang === "en" ? "Hear a conversation, not just a claim" : "别只看介绍，听它怎么陪你"}
        </h2>
        <span className="rounded-full border border-[#ddd6ca] bg-white/70 px-2.5 py-1 text-[10px] text-[#6b6e76]">
          {lang === "en" ? "Prerecorded voices" : "预录制示例语音"}
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[#777268]">
        {lang === "en"
          ? "Three scripted moments about memory, useful information and being a considerate companion. No microphone is used, and demo memories never enter your account."
          : "三个记住事情、查找信息、知道分寸的小场景。不会使用麦克风，示例中的记忆也不会写进你的账号。"}
      </p>

      <div className="mt-4 grid gap-2 sm:grid-cols-3" role="group" aria-label={lang === "en" ? "Choose a demo scenario" : "选择一个示例场景"}>
        {SCENARIOS.map((item) => {
          const selected = item.id === scenario.id;
          return (
            <button
              type="button"
              key={item.id}
              data-scene-id={item.id}
              aria-pressed={selected}
              onClick={() => playStep(0, item)}
              className={`h-full rounded-2xl border p-3 text-left transition hover:border-[#8e7db0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700 ${
                selected ? "border-violet-300 bg-violet-50" : "border-[#e3ddd2] bg-white/65"
              }`}
            >
              <span className="block text-[13px] font-semibold text-[#27232f]">{m(item.title)}</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-[#817a70]">{m(item.summary)}</span>
              <span className="mt-2 inline-block text-[10px] font-medium text-violet-700">
                {lang === "en" ? "Play the opening →" : "听听开场 →"}
              </span>
            </button>
          );
        })}
      </div>

      <div className="card mt-3 rounded-3xl p-4 sm:p-5">
        <div className={`flex items-start gap-3 ${step.who === "user" ? "flex-row-reverse text-right" : ""}`}>
          <div className="mt-1 shrink-0">
            {step.who === "agent" ? (
              <Orb size={36} pal={PERSONA_PAL[persona]}>
                <PersonaIcon id={persona} size={18} />
              </Orb>
            ) : (
              <div className="grid h-9 w-9 place-content-center rounded-full bg-[#17171b] text-[10px] font-semibold text-white" aria-hidden="true">
                {lang === "en" ? "U" : "示"}
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[#332a3c]">{who}</span>
              <span className="text-[#9a958a]">{index + 1} / {scenario.steps.length}</span>
              {playing && <span className="text-violet-700">{lang === "en" ? "Playing" : "正在播放"}</span>}
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-7 text-[#27231f]">
              {m(step.text)}
            </p>
          </div>
        </div>

        {step.tags && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {step.tags.map((tag) => (
              <span
                key={`${tag.kind}-${m(tag.text)}`}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] leading-4 ${
                  tag.kind === "memory"
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : tag.kind === "search"
                      ? "border-sky-200 bg-sky-50 text-sky-800"
                      : "border-[#e3ddd2] bg-white text-[#6b6e76]"
                }`}
              >
                {tag.kind === "memory"
                  ? <MemoryIcon size={12} color="currentColor" />
                  : <SparkleIcon size={11} color="currentColor" />}
                {demoText(m(tag.text), lang)}
              </span>
            ))}
          </div>
        )}

        {step.source && (
          <div className="mt-3 rounded-2xl border border-sky-200 bg-sky-50 px-3 py-2.5">
            <a
              href={step.source.url}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-medium text-sky-800 underline decoration-sky-300 underline-offset-2"
            >
              {m(step.source.label)} ↗
            </a>
            <p className="mt-1 text-[11px] leading-relaxed text-sky-900/75">{m(step.source.note)}</p>
          </div>
        )}

        <audio
          ref={audio}
          className="mt-4 h-10 w-full"
          controls
          preload="none"
          src={initialUrl}
          aria-label={`${who} · ${index + 1} / ${scenario.steps.length}`}
          aria-describedby={transcriptId}
          onPlay={() => { setPlaying(true); setError(null); }}
          onPause={() => setPlaying(false)}
          onError={() => {
            setPlaying(false);
            setError(lang === "en"
              ? "The audio is unavailable. The full transcript is available below."
              : "音频暂时不可用，完整文字稿在下方。");
          }}
        />
        {error && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-rose-700" role="status">
            <span>{error}</span>
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => { if (transcript.current) transcript.current.open = true; }}
            >
              {lang === "en" ? "Read the script" : "展开文字稿"}
            </button>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-3">
          {!playing && !finished && (
            <button type="button" data-demo-primary className="btn-dark px-5 py-2 text-xs" onClick={() => playStep(index)} disabled={!step}>
              {step.who === "user"
                ? (lang === "en" ? "Hear the example user's reply" : "听示例用户的回答")
                : index === 0
                  ? (lang === "en" ? "Play the greeting" : "播放搭子的开场")
                  : (lang === "en" ? "Hear the companion's reply" : "听搭子的回应")}
            </button>
          )}
          {playing && (
            <button type="button" className="btn-line px-5 py-2 text-xs" onClick={() => audio.current?.pause()}>
              {lang === "en" ? "Pause" : "暂停一下"}
            </button>
          )}
          {finished && (
            <button type="button" className="btn-line px-5 py-2 text-xs" onClick={() => playStep(0, scenario)}>
              {lang === "en" ? "Listen again" : "再听一遍"}
            </button>
          )}
          <p aria-live="polite" className="text-[11px] leading-relaxed text-[#8a867c]">
            {finished
              ? (lang === "en" ? "That completes this example." : "这一段听完了，可以换个场景。")
              : (lang === "en"
                ? "After each line, choose when to continue. Example replies are prerecorded, not your microphone."
                : "每句结束后由你决定何时继续。示例回答也是提前录好的，不需要你出声。")}
          </p>
        </div>

        <ol className="mt-4 flex flex-wrap items-center gap-1.5" aria-label={lang === "en" ? "Jump to a line" : "选择要听的一句"}>
          {scenario.steps.map((item, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => playStep(i)}
                aria-current={i === index ? "step" : undefined}
                aria-label={`${item.who === "agent" ? agentLabel(lang) : demoUserLabel(lang)} · ${i + 1} / ${scenario.steps.length}`}
                className={`flex h-8 w-8 items-center justify-center rounded-full border text-[11px] transition ${
                  i === index
                    ? "border-violet-500 bg-violet-100 font-semibold text-violet-800"
                    : "border-[#e3ddd2] bg-white text-[#8a867c]"
                }`}
              >
                {i + 1}
              </button>
            </li>
          ))}
          <li aria-hidden="true" className="ml-2 text-[11px] text-[#9a958a]">{lang === "en" ? "each line" : "逐句听"}</li>
        </ol>

        <details id={transcriptId} ref={transcript} className="mt-4 rounded-2xl border border-[#e8e1d7] bg-white/60 px-3 py-2.5">
          <summary className="cursor-pointer text-xs font-medium text-[#6b6e76]">
            {lang === "en" ? "Read the full transcript" : "看完整文字稿"}
          </summary>
          <ol className="mt-3 space-y-3 text-xs leading-6">
            {scenario.steps.map((line, i) => (
              <li key={i} className={line.who === "user" ? "text-right" : ""}>
                <span className="mr-2 font-semibold text-[#6b6e76]">{line.who === "agent" ? agentLabel(lang) : demoUserLabel(lang)}</span>
                <span>{m(line.text)}</span>
              </li>
            ))}
          </ol>
        </details>
      </div>

      {finished && onStart && (
        <div className="mt-4 rounded-3xl border border-violet-200 bg-violet-50/70 p-4">
          <h3 className="text-sm font-semibold text-violet-950">
            {lang === "en" ? "Now it's your turn" : "接下来，换成你来说"}
          </h3>
          <ol className="mt-2 space-y-1 text-xs leading-6 text-violet-900/75">
            <li>1. {lang === "en" ? "Sign in or try with a nickname" : "先登录，或填个称呼试用"}</li>
            <li>2. {lang === "en" ? "Pick your companion" : "选一个喜欢的搭子"}</li>
            <li>3. {lang === "en" ? "Start voice chat, allow the microphone, and speak" : "点击「语音开聊」，允许使用麦克风，然后直接说话"}</li>
          </ol>
          <button
            type="button"
            className="btn-dark mt-3 px-5 py-2 text-xs"
            onClick={() => { audio.current?.pause(); onStart(); }}
          >
            {lang === "en" ? "Try a real conversation →" : "去试试真实对话 →"}
          </button>
        </div>
      )}

      <p className="mt-3 text-[11px] leading-relaxed text-[#9a958a]">
        {lang === "en"
          ? "Voices are synthesized in advance. The characters and memories are examples; the linked reference pages are real. No user voice, account memory, live model or search request is used here."
          : "声音均为提前合成，人物与记忆是示例，资料链接来自真实官方网站。这里不使用用户本人声音、账号记忆、实时模型或实时搜索。"}
      </p>
    </section>
  );
}
