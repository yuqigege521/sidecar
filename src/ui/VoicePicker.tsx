// The speaking-voice pill: engine (AssemblyAI TTS / browser voice), voice and
// style selection with a preview.

import { useEffect, useState } from "react";
import { useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { getLang, t } from "../lib/i18n";
import {
  AAI_VOICES,
  VOICE_STYLES,
  availableVoices,
  getVoicePrefs,
  saveVoicePrefs,
  ttsVoiceFor,
  voicesForLang,
  type VoicePrefs,
} from "../lib/voice";
import { speakText, type TtsSpeak } from "../lib/speech";
import { type PersonaId } from "./personas";

export function VoicePicker({
  persona,
  userId,
}: {
  persona: PersonaId;
  userId?: Id<"users">;
}) {
  const rawTtsSpeak = useAction(api.tts.speak);
  const ttsSpeak: TtsSpeak = (args) =>
    rawTtsSpeak({ ...args, ...(userId ? { userId } : {}) });
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() =>
    availableVoices(),
  );
  const [prefs, setPrefs] = useState<VoicePrefs>(() => getVoicePrefs());
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const refresh = () => setVoices(availableVoices());
    refresh();
    window.speechSynthesis.addEventListener("voiceschanged", refresh);
    return () =>
      window.speechSynthesis.removeEventListener("voiceschanged", refresh);
  }, []);

  const update = (next: VoicePrefs) => {
    saveVoicePrefs(next);
    setPrefs(next);
  };

  const styleLabel =
    VOICE_STYLES.find((s) => s.id === prefs.style)?.label ?? t("自然");
  const chosenVoice = voices.find((v) => v.voiceURI === prefs.voiceURI);
  const lang = getLang();
  // What will actually be spoken: in English mode a Chinese-only voice is
  // swapped for the English default, so show that one as selected.
  const effective = ttsVoiceFor(lang, prefs);
  const aaiVoice =
    AAI_VOICES.find((v) => v.id === effective.voiceId) ?? AAI_VOICES[0];
  const pillLabel =
    prefs.engine === "assemblyai"
      ? `${aaiVoice.label.split(" · ")[0]} · TTS`
      : `${chosenVoice ? chosenVoice.name.replace(/ - .*$/, "") : t("浏览器声音")}`;

  const preview = async () => {
    if (previewing) return;
    setPreviewing(true);
    try {
      await speakText(t("你好呀，是这样的声音，还可以吗？"), persona, ttsSpeak);
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex max-w-[9rem] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4b4f57] transition hover:border-[#101114] sm:max-w-[12rem]"
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#101114]" />
        <span className="truncate">{`${pillLabel} · ${styleLabel}`}</span>
      </button>
      {open && (
        <div className="anim-fade absolute right-0 top-[calc(100%+8px)] z-30 w-[min(20rem,calc(100vw-2.5rem))] rounded-2xl border border-[#e3ddd2] bg-white p-3.5 shadow-[0_24px_50px_-20px_rgba(16,17,20,.35)]">
          <p className="text-[11px] font-semibold text-[#101114]">{t("朗读引擎")}</p>
          <div className="mt-1.5 flex gap-1.5">
            {(
              [
                { id: "assemblyai", label: "AssemblyAI TTS" },
                { id: "browser", label: t("浏览器语音") },
              ] as const
            ).map((engine) => (
              <button
                key={engine.id}
                type="button"
                onClick={() => update({ ...prefs, engine: engine.id })}
                aria-pressed={prefs.engine === engine.id}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  prefs.engine === engine.id
                    ? "bg-[#101114] text-white"
                    : "border border-[#e3ddd2] bg-white text-[#6b6e76] hover:text-[#101114]"
                }`}
              >
                {engine.label}
              </button>
            ))}
          </div>

          {prefs.engine === "assemblyai" ? (
            <>
              <p className="mt-3 text-[11px] font-semibold text-[#101114]">
                {t("声音")}
                <span className="ml-1 font-normal text-[#9a958a]">
                  {t("AssemblyAI 文本转语音")}
                </span>
              </p>
              <select
                value={effective.voiceId}
                onChange={(event) =>
                  update({ ...prefs, aaiVoice: event.target.value })
                }
                aria-label={t("选择 AssemblyAI 声音")}
                className="mt-1.5 w-full rounded-xl border border-[#ddd6ca] bg-white px-2.5 py-1.5 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
              >
                {voicesForLang(lang).map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#9a958a]">
                {t("更多声音可以在 AssemblyAI 控制台的 Text to Speech 库里找到；告诉我想要的，我加进列表。")}
              </p>
            </>
          ) : (
            <>
              <p className="mt-3 text-[11px] font-semibold text-[#101114]">
                {t("声音")}
                <span className="ml-1 font-normal text-[#9a958a]">{t("由浏览器提供")}</span>
              </p>
              <select
                value={prefs.voiceURI}
                onChange={(event) =>
                  update({ ...prefs, voiceURI: event.target.value })
                }
                aria-label={t("选择朗读声音")}
                className="mt-1.5 w-full rounded-xl border border-[#ddd6ca] bg-white px-2.5 py-1.5 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
              >
                <option value="">{t("自动（优先中文声音）")}</option>
                {voices.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} · {voice.lang}
                  </option>
                ))}
              </select>
              {voices.length === 0 && (
                <p className="mt-1.5 text-[11px] text-[#9a958a]">
                  {t("这个浏览器还没报告可用声音，先点「试听一句」看看。")}
                </p>
              )}
            </>
          )}

          <p className="mt-3 text-[11px] font-semibold text-[#101114]">
            {t("风格")}
            <span className="ml-1 font-normal text-[#9a958a]">
              {prefs.engine === "assemblyai" ? t("调整播放速度") : t("语速 / 音调")}
            </span>
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {VOICE_STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                onClick={() => update({ ...prefs, style: style.id })}
                aria-pressed={prefs.style === style.id}
                className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  prefs.style === style.id
                    ? "bg-[#101114] text-white"
                    : "border border-[#e3ddd2] bg-white text-[#6b6e76] hover:text-[#101114]"
                }`}
              >
                {style.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={previewing}
            onClick={() => void preview()}
            className="mt-3 w-full rounded-full border border-[#e3ddd2] bg-white px-3 py-1.5 text-xs font-medium text-[#101114] transition hover:border-[#101114] disabled:opacity-50"
          >
            {previewing ? t("正在合成…") : t("试听一句")}
          </button>
        </div>
      )}
    </div>
  );
}
