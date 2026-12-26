/** Decide whether a line may speak, notify, or interrupt under this preference. */
export function allowsAgentInterruption(kind: string, autoEnabled: boolean): boolean {
  if (kind === "control") return false;
  if (kind === "remark" || kind === "proactive") return autoEnabled;
  // A direct reply, greeting or requested recap still counts as user interaction.
  return true;
}
