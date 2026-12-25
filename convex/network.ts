export const DEFAULT_REQUEST_TIMEOUT_MS = 45_000;

/** Timeout + cancellation for every outbound call; preserves outer SDK aborts. */
export async function fetchWithDeadline(
  url: RequestInfo | URL,
  init: RequestInit | undefined,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const upstream = init?.signal;
  const onUpstreamAbort = () => controller.abort();
  if (upstream) {
    if (upstream.aborted) controller.abort();
    else upstream.addEventListener("abort", onUpstreamAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error("AI_REQUEST_TIMEOUT")), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener("abort", onUpstreamAbort);
  }
}
