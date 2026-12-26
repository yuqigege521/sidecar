/** Conservative, local trigger for attaching the two latest frames to a question. */
export function wantsVisualContext(text: string): boolean {
  const value = text.trim().toLocaleLowerCase();
  if (!value) return false;
  return /屏幕|截图|画面|界面|图上|图里|这关|按钮|图标|窗口|英雄|装备|技能|这个|那个|这里|那里|怎么办|怎么过|怎么打|点哪|看看/.test(value)
    || /\b(?:screen|screenshot|picture|image|window|button|this|that|here|there|how|what|why|look)\b/i.test(value);
}
