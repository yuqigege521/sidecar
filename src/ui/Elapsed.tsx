import { useEffect, useState } from "react";
import { formatClock } from "./commonUtils";

export function Elapsed({ since, until }: { since: number; until?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until !== undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const end = until ?? now;
  return (
    <span className="mono rounded-full border border-[#e3ddd2] bg-white/70 px-2.5 py-1 text-[13px] text-[#4b4f57]">
      {formatClock((end - since) / 1000)}
    </span>
  );
}
