// Personas, screen-capture cadence and feature chips (labels come from t()).

import { t } from "../lib/i18n";

export const PERSONAS = [
  { id: "friend", label: t("老友"), desc: t("陪你玩、什么都聊，好奇你在干嘛") },
  { id: "roast", label: t("损友"), desc: t("嘴替吐槽，损但不恶毒") },
  { id: "commentator", label: t("解说员"), desc: t("实时解说你的操作") },
  { id: "coach", label: t("教练"), desc: t("先损一句，再给建议") },
] as const;

export type PersonaId = (typeof PERSONAS)[number]["id"];

export const PERSONA_BY_ID: Record<PersonaId, (typeof PERSONAS)[number]> = {
  friend: PERSONAS[0],
  roast: PERSONAS[1],
  commentator: PERSONAS[2],
  coach: PERSONAS[3],
};

export const PERSONA_PAL: Record<PersonaId, string> = {
  friend: "pal-friend",
  roast: "pal-roast",
  commentator: "pal-commentator",
  coach: "pal-coach",
};

// Ring colour for the desktop pointer overlay, one per persona.
export const PERSONA_RING: Record<PersonaId, string> = {
  friend: "#8b5cf6",
  roast: "#f43f5e",
  commentator: "#0ea5e9",
  coach: "#22c55e",
};

export const PERSONA_PITCH: Record<PersonaId, number> = {
  friend: 1.0,
  roast: 1.0,
  commentator: 1.18,
  coach: 0.94,
};

export const CADENCES = [
  { label: t("静默"), seconds: 0 },
  { label: t("很少"), seconds: 45 },
  { label: t("偶尔"), seconds: 15 },
  { label: t("话痨"), seconds: 5 },
] as const;

export const FEATURES = [t("语音实时对话"), t("屏幕感知"), t("长期记忆"), t("主动找话题"), t("联网搜索")];
