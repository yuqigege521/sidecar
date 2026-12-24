// Personal center: account line, usage windows (estimated cost, tokens),
// look budget, per-kind breakdown, recent calls, recent errors.

import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Doc } from "../../convex/_generated/dataModel";
import { langTag, t } from "../lib/i18n";

const USAGE_KIND_LABELS: Record<string, string> = {
  chat: t("聊天回复"),
  look: t("看屏幕"),
  proactive: t("主动搭话"),
  greet: t("开场白"),
  summary: t("收尾小结"),
  tts: t("语音朗读"),
  stt: t("语音识别"),
  search: t("联网搜索"),
};

export function formatUsd(value: number): string {
  if (!value) return "$0";
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString(langTag());
}

export function ProfileView({
  user,
  onBack,
  onToast,
  onSignOut,
}: {
  user: Doc<"users">;
  onBack: () => void;
  onToast: (message: string) => void;
  onSignOut?: () => void;
}) {
  void onToast;
  const usage = useQuery(api.usage.summary, { userId: user._id });
  const errors = useQuery(api.errors.recent, { userId: user._id });
  const tzLabel = (() => {
    if (typeof user.tzOffsetMinutes !== "number") return t("时区未记录");
    const hours = -user.tzOffsetMinutes / 60;
    const sign = hours >= 0 ? "+" : "";
    return `UTC${sign}${Number.isInteger(hours) ? hours : hours.toFixed(1)}`;
  })();
  const lookPercent = usage
    ? Math.min(
        100,
        Math.max(
          Math.round((usage.looksLastHour / Math.max(1, usage.lookBudget)) * 100),
          Math.round(
            (usage.lookSpend.estCostUsd / Math.max(0.01, usage.lookBudgetUsd)) * 100,
          ),
        ),
      )
    : 0;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-28 pt-8 sm:px-6 sm:pt-12">
      <button type="button" onClick={onBack} className="btn-line px-3.5 py-1.5 text-xs">
        {t("← 返回")}
      </button>
      <header className="anim-rise mt-6 text-center">
        <p className="eyebrow">{t("个人中心")}</p>
        <h1 className="display mt-3 text-[2rem] sm:text-4xl">{user.nickname}</h1>
        <p className="lede mx-auto mt-3 max-w-xl text-sm">
          {user.workosId
            ? t("已通过 WorkOS 登录，数据跟着账号走。")
            : t("设备模式：这台设备上的昵称登录。")}
          {" "}{t("加入于 {0} · {1}", new Date(user.createdAt).toLocaleDateString(langTag()), tzLabel)}
        </p>
      </header>

      {usage === undefined ? (
        <p className="mt-10 text-center text-sm text-[#8a867c]">{t("在读了…")}</p>
      ) : usage === null ? (
        <p className="mt-10 text-center text-sm text-[#8a867c]">{t("暂时读不到用量。")}</p>
      ) : (
        <>
          <section className="mt-8 grid gap-3 sm:grid-cols-3" aria-label={t("用量窗口")}>
            {(
              [
                { label: t("最近 1 小时"), totals: usage.hour },
                { label: t("今天"), totals: usage.today },
                { label: t("近 7 天"), totals: usage.week },
              ] as const
            ).map(({ label, totals }) => (
              <div key={label} className="card p-4 sm:p-5">
                <p className="text-[11px] tracking-wide text-[#9a958a]">{label}</p>
                <p className="mt-1 font-mono text-2xl font-bold text-[#101114]">
                  {formatUsd(totals.estTotalUsd)}
                </p>
                <p className="mt-0.5 text-[11px] text-[#7c8088]">
                  {t("估算费用（模型 + 朗读）")}
                </p>
                <p className="mt-1 text-[10px] text-[#9a958a]">
                  {t(
                    "模型 {0} · 朗读 {1}",
                    formatUsd(totals.estCostUsd),
                    formatUsd(totals.estTtsCostUsd),
                  )}
                </p>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#5b5e66]">
                  <dt>{t("模型调用")}</dt>
                  <dd className="text-right font-medium text-[#101114]">
                    {t("{0} 次", formatCount(totals.llmCalls))}
                  </dd>
                  <dt>{t("输入 tokens")}</dt>
                  <dd className="text-right font-medium text-[#101114]">
                    {formatCount(totals.inputTokens)}
                  </dd>
                  <dt>{t("输出 tokens")}</dt>
                  <dd className="text-right font-medium text-[#101114]">
                    {formatCount(totals.outputTokens)}
                  </dd>
                </dl>
              </div>
            ))}
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("看屏额度")}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-bold text-[#101114]">{t("看屏额度")}</p>
              <p className="text-[11px] text-[#7c8088]">
                {t(
                  "最近 1 小时 {0} / {1} 次 · 估算 {2}",
                  usage.looksLastHour,
                  usage.lookBudget,
                  formatUsd(usage.lookSpend.estCostUsd),
                )}
              </p>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#efeae1]">
              <div
                className="h-full rounded-full bg-[#101114]"
                style={{ width: `${lookPercent}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-[#9a958a]">
              {t(
                "一小时里看屏幕的次数到上限（{0} 次）或估算费用到上限（{1}）后，自动抓拍会歇 5 分钟再继续。",
                usage.lookBudget,
                formatUsd(usage.lookBudgetUsd),
              )}
            </p>
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("按类型统计")}>
            <p className="text-sm font-bold text-[#101114]">{t("近 7 天 · 按类型")}</p>
            {usage.byKind.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">
                {t("还没有用量记录：聊一句、让它看一眼屏幕，这里就会有数。")}
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-[12px]">
                  <thead className="text-[11px] text-[#9a958a]">
                    <tr>
                      <th className="py-1.5 pr-2 font-medium">{t("类型")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("次数")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("输入 tokens")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("输出 tokens")}</th>
                      <th className="py-1.5 pr-2 text-right font-medium">{t("字数")}</th>
                      <th className="py-1.5 text-right font-medium">{t("≈ 费用")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.byKind.map((row) => (
                      <tr key={row.kind} className="border-t border-[#f1ede5]">
                        <td className="py-1.5 pr-2 font-medium text-[#101114]">
                          {USAGE_KIND_LABELS[row.kind] ?? row.kind}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {formatCount(row.events)}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {row.inputTokens ? formatCount(row.inputTokens) : "—"}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {row.outputTokens ? formatCount(row.outputTokens) : "—"}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#4b4f57]">
                          {row.ttsChars ? formatCount(row.ttsChars) : "—"}
                        </td>
                        <td className="py-1.5 text-right font-medium text-[#101114]">
                          {row.estCostUsd ? formatUsd(row.estCostUsd) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("最近的调用")}>
            <p className="text-sm font-bold text-[#101114]">{t("最近发生的")}</p>
            {usage.recent.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">{t("还没有记录。")}</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5 text-[12px] text-[#4b4f57]">
                {usage.recent.map((event, index) => (
                  <li
                    key={`${event.at}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-[#f1ede5] pb-1.5 last:border-b-0 last:pb-0"
                  >
                    <span className="font-medium text-[#101114]">
                      {USAGE_KIND_LABELS[event.kind] ?? event.kind}
                    </span>
                    <span className="font-mono text-[11px] text-[#8a867c]">
                      {event.inputTokens ? t("入 {0} · ", formatCount(event.inputTokens)) : ""}
                      {event.outputTokens ? t("出 {0} · ", formatCount(event.outputTokens)) : ""}
                      {event.chars ? t("{0} 字 · ", formatCount(event.chars)) : ""}
                      {new Date(event.at).toLocaleString(langTag(), {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card mt-4 p-4 sm:p-5" aria-label={t("最近出错")}>
            <p className="text-sm font-bold text-[#101114]">{t("最近出错")}</p>
            {errors === undefined ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">{t("在读了…")}</p>
            ) : errors.length === 0 ? (
              <p className="mt-2 text-[12px] text-[#8a867c]">
                {t("这 7 天没有出错记录。")}
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5 text-[12px] text-[#4b4f57]">
                {errors.map((err) => (
                  <li
                    key={err._id}
                    className="border-b border-[#f1ede5] pb-1.5 last:border-b-0 last:pb-0"
                  >
                    <span className="block break-words text-[#101114]">{err.message}</span>
                    <span className="mt-0.5 block font-mono text-[11px] text-[#8a867c]">
                      {err.source === "client" ? t("浏览器") : t("服务器")} · {err.where} ·{" "}
                      {new Date(err.at).toLocaleString(langTag(), {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="mt-5 text-[11px] leading-relaxed text-[#9a958a]">
            {t("模型费用是估算：按 {0} 的输入 ${1}/M、缓存输入 ${2}/M、输出 ${3}/M 计算，实际以服务商账单为准。", usage.pricing.model, usage.pricing.inputPerMillion, usage.pricing.cachedInputPerMillion, usage.pricing.outputPerMillion)}
            {" "}
            {t("语音朗读按真正合成（非缓存）的字数估算（每千字 ${0}），语音识别按每次流式会话或一键转写计次，联网搜索按调用次数计。", usage.pricing.ttsPerThousandChars)}
            {" "}
            {t("明细最多保留 90 天；删掉对话不会删掉用量记录（它们不含聊天内容）。")}
          </p>
        </>
      )}

      {onSignOut ? (
        <div className="mt-8 text-center">
          <button type="button" onClick={onSignOut} className="btn-line px-4 py-2 text-xs">
            {t("退出登录")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- auth + app shell ---------- */
