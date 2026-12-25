// “What it remembers about you”: list, edit in place, add by hand, forget,
// clear all data.

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { type Id } from "../../convex/_generated/dataModel";
import { t } from "../lib/i18n";
import {
  Orb,
  MemoryIcon,
  ChevronDownIcon,
  CloseIcon,
} from "./common";

export function MemoriesPanel({
  userId,
  onCleared,
}: {
  userId: Id<"users">;
  onCleared?: () => void;
}) {
  const memories = useQuery(api.sidecar.listMemories, { userId });
  const deleteMemory = useMutation(api.sidecar.deleteMemory);
  const updateMemory = useMutation(api.sidecar.updateMemory);
  const clearMyData = useMutation(api.sidecar.clearMyData);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<Id<"memories"> | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const addMemory = useMutation(api.sidecar.addMemory);
  const [newMemory, setNewMemory] = useState("");
  const [addingMemory, setAddingMemory] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const list = memories ?? [];
  const kindLabel = (kind: string) =>
    kind === "event" ? t("事件") : kind === "preference" ? t("偏好") : t("事实");
  const kindColor = (kind: string) =>
    kind === "event"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : kind === "preference"
        ? "border-violet-200 bg-violet-50 text-violet-700"
        : "border-sky-200 bg-sky-50 text-sky-700";
  return (
    <section className="card p-5 sm:p-6">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
      >
        <div className="flex items-center gap-3">
          <Orb size={30} pal="pal-friend">
            <MemoryIcon size={15} />
          </Orb>
          <div>
            <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-[#101114]">
              {t("它记得的你")}
              <span className="mono rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#6b6e76]">
                {list.length}
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-[#7c8088]">
              {t("聊过的事会被记下来，可以随时删掉")}
            </p>
          </div>
        </div>
        <span
          className={`text-[#8a867c] transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        >
          <ChevronDownIcon size={15} />
        </span>
      </button>
      {open && (
        <div className="mt-4 flex flex-col gap-2">
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void (async () => {
              if (addingMemory) return;
              const text = newMemory.trim();
              if (!text) return;
              setAddingMemory(true);
              try {
                await addMemory({ userId, text });
                setNewMemory("");
              } finally {
                setAddingMemory(false);
              }
              })();
            }}
          >
            <input
              value={newMemory}
              onChange={(event) => setNewMemory(event.target.value)}
              maxLength={200}
              aria-label={t("手动记一条")}
              placeholder={t("手动让它记住一件事（比如：我对花生过敏）")}
              className="field min-w-0 flex-1 !rounded-xl !px-3 !py-1.5 !text-xs"
            />
            <button
              type="submit"
              disabled={addingMemory || !newMemory.trim()}
              className="shrink-0 rounded-full border border-[#e3ddd2] bg-white px-3 py-1.5 text-[11px] font-medium text-[#101114] transition hover:border-[#101114] disabled:opacity-40"
            >
              {addingMemory ? "…" : t("记一条")}
            </button>
          </form>
          {list.length === 0 && (
            <p className="rounded-2xl border border-dashed border-[#ddd6ca] px-3 py-4 text-center text-xs text-[#8a867c]">
              {t("还没有记忆。聊聊你自己，它会慢慢记住。")}
            </p>
          )}
          {list.map((memory) =>
            editingId === memory._id ? (
              <form
                key={memory._id}
                className="flex items-start gap-2.5 rounded-2xl border border-[#101114] bg-white px-3 py-2 text-xs text-[#22252b]"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (savingEdit) return;
                  const next = editDraft.trim();
                  if (!next) return;
                  setSavingEdit(true);
                  void updateMemory({ memoryId: memory._id, text: next })
                    .then(() => {
                      setEditingId(null);
                    })
                    .finally(() => setSavingEdit(false));
                }}
              >
                <span
                  className={`mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${kindColor(memory.kind)}`}
                >
                  {kindLabel(memory.kind)}
                </span>
                <input
                  autoFocus
                  value={editDraft}
                  onChange={(event) => setEditDraft(event.target.value)}
                  maxLength={200}
                  aria-label={t("修改这条记忆")}
                  className="min-w-0 flex-1 rounded-lg border border-[#ddd6ca] bg-white px-2 py-1 text-xs text-[#101114] focus:border-[#101114] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingEdit || !editDraft.trim()}
                  className="shrink-0 rounded-full bg-[#101114] px-2 py-0.5 text-[10px] font-medium text-white disabled:opacity-40"
                >
                  {savingEdit ? "…" : t("保存")}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="shrink-0 rounded-full border border-[#e3ddd2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#6b6e76]"
                >
                  {t("取消")}
                </button>
              </form>
            ) : (
              <div
                key={memory._id}
                className="flex items-start gap-2.5 rounded-2xl border border-[#ece7dd] bg-white px-3 py-2 text-xs text-[#22252b]"
              >
                <span
                  className={`mt-0.5 shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${kindColor(memory.kind)}`}
                >
                  {kindLabel(memory.kind)}
                </span>
                <span className="min-w-0 flex-1 break-words leading-relaxed">
                  {memory.text}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setEditDraft(memory.text);
                    setEditingId(memory._id);
                  }}
                  className="shrink-0 rounded-full px-1.5 text-[10px] text-[#8a867c] transition hover:text-[#101114]"
                  title={t("改一下这条")}
                  aria-label={t("改一下这条记忆")}
                >
                  {t("改")}
                </button>
                <button
                  onClick={() => void deleteMemory({ memoryId: memory._id })}
                  className="shrink-0 text-[#b3ac9e] transition hover:text-rose-600"
                  title={t("忘掉这条")}
                  aria-label={t("忘掉这条记忆")}
                >
                  <CloseIcon size={13} />
                </button>
              </div>
            ),
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#ece7dd] pt-3">
            <span className="text-[10px] leading-relaxed text-[#9a958a]">
              {t("截图 24 小时后自动删除；也可以一键清空所有对话、截图、记忆和话题")}
            </span>
            {confirmingClear ? (
              <span className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => {
                    setClearing(true);
                    void clearMyData({ userId })
                      .then(() => {
                        setClearing(false);
                        setConfirmingClear(false);
                        onCleared?.();
                      })
                      .catch(() => setClearing(false));
                  }}
                  className="shrink-0 rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-rose-700 disabled:opacity-50"
                >
                  {clearing ? t("正在清空…") : t("确定清空")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  className="rounded-full border border-[#e3ddd2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6b6e76]"
                >
                  {t("取消")}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                className="shrink-0 rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-600 transition hover:border-rose-400"
              >
                {t("清空我的全部数据")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------- voice studio ---------- */
