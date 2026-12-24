// Screen looks allowed per session in a rolling hour before the brake pulls.
// Kept in its own module so the constant can be shared by the action tests.
export const LOOK_BUDGET_PER_HOUR = 120;

/**
 * Estimated spend cap per rolling hour for screen looks (LLM cost of the
 * vision calls, see estimateLlmCostUsd). Whichever of the count cap and this
 * cost cap is hit first pulls the brake — a look with an extra web-search
 * rewrite costs several times a plain one, so counting alone is not enough.
 */
export const LOOK_BUDGET_USD_PER_HOUR = 0.3;
