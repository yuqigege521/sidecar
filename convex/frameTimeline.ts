export type TimelineFrame = {
  activity?: string;
  note?: string;
  takenAt: number;
};

/** A bounded, deterministic recap of actual frames, not invented game history. */
export function frameTimeline(
  frames: TimelineFrame[],
  now: number,
): string {
  const groups: { activity: string; takenAt: number; changed: boolean }[] = [];
  const ordered = [...frames].sort((a, b) => a.takenAt - b.takenAt);
  for (const frame of ordered) {
    if (!frame.activity?.trim()) continue;
    // Avoid pretending to know what a long-paused user is doing right now.
    if (now - frame.takenAt > 15 * 60_000) continue;
    const activity = frame.activity.trim().slice(0, 48);
    const last = groups[groups.length - 1];
    if (last?.activity === activity) {
      last.changed = last.changed || frame.note === "changed";
    } else {
      groups.push({ activity, takenAt: frame.takenAt, changed: frame.note === "changed" });
    }
  }
  return groups.slice(-4).map((group) => {
    const minutes = Math.max(0, Math.round((now - group.takenAt) / 60_000));
    const when = minutes === 0 ? "刚刚" : `${minutes} 分钟前`;
    return `${when}：${group.activity}${group.changed ? "（画面切换）" : ""}`;
  }).join("\n");
}
