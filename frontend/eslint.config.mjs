import { registerHooks } from "node:module";
import { defineConfig, globalIgnores } from "eslint/config";

// typescript-eslint 8 throws on TS 7, which has no JS compiler API. Inside this ESLint
// process only, resolve `typescript` to TS 6 (the `typescript6` alias), as the TS 7
// release notes advise for typescript-eslint. The app, `tsc` and `next build` stay on TS 7.
// Not `@typescript/typescript6`: npm hoists its inner typescript@6, which sorts before
// `typescript` and takes over `.bin/tsc`. `typescript6` sorts after, so TS 7 keeps the bin.
// shortcut: process-wide redirect; delete it, the typescript6 alias devDependency
// and the dynamic imports below once typescript-eslint supports TS 7 (typescript-eslint#10940).
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(specifier === "typescript" ? "typescript6" : specifier, context),
});

// Dynamic so the hook is in place before typescript-eslint loads.
const { default: nextVitals } = await import("eslint-config-next/core-web-vitals");
const { default: nextTs } = await import("eslint-config-next/typescript");

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
