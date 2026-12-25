// WorkOS visibility/configuration helpers, intentionally outside a React module.
export const WORKOS_ENABLED = Boolean(import.meta.env.VITE_WORKOS_CLIENT_ID);

type AuthKitProfile = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
};

export function workosDisplayName(profile: AuthKitProfile | null | undefined): string {
  const full = [profile?.firstName, profile?.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  if (full) return full.slice(0, 24);
  const local = profile?.email?.split("@")[0]?.trim();
  return local ? local.slice(0, 24) : "";
}
