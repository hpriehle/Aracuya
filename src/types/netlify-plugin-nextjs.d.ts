// The plugin ships no types. This mirrors shouldEnableSkewProtection in the installed
// @netlify/plugin-nextjs (dist/build/skew-protection.js); ctx lists only what it reads.
declare module "@netlify/plugin-nextjs/dist/build/skew-protection.js" {
  type EnabledOrDisabledReason =
    | "off-default"
    | "off-no-valid-deploy-id"
    | "off-no-valid-deploy-id-env-var"
    | "on-ff"
    | "on-env-var"
    | "off-env-var";

  export function shouldEnableSkewProtection(ctx: {
    featureFlags?: Record<string, unknown>;
    constants: { IS_LOCAL?: boolean };
  }): { enabled: boolean; enabledOrDisabledReason: EnabledOrDisabledReason; token?: string };
}
