import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

// WorkOS AuthKit: validate the JWTs the AuthKit React SDK sends to Convex.
// Template from convex/docs/auth/authkit/_auth_config_ts.mdx. When the client
// id isn't configured (e.g. a local dev deployment), no provider is declared
// and the app falls back to its device-based sign-in.
const clientId = env.WORKOS_CLIENT_ID;

export default {
  providers: clientId
    ? [
        {
          type: "customJwt",
          issuer: `https://api.workos.com/`,
          algorithm: "RS256",
          jwks: `https://api.workos.com/sso/jwks/${clientId}`,
          applicationID: clientId,
        },
        {
          type: "customJwt",
          issuer: `https://api.workos.com/user_management/${clientId}`,
          algorithm: "RS256",
          jwks: `https://api.workos.com/sso/jwks/${clientId}`,
        },
      ]
    : [],
} satisfies AuthConfig;
