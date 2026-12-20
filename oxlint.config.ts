import cloudflare from "@cloudflare/oxlint-config";

export default {
  ...cloudflare,
  overrides: [
    ...cloudflare.overrides,
    // Require the same value safety from test fixtures as application code.
    {
      files: ["**/*.ts"],
      rules: {
        "typescript/no-explicit-any": "error",
        "typescript/no-non-null-assertion": "error",
        "typescript/no-unsafe-argument": "error",
        "typescript/no-unsafe-assignment": "error",
        "typescript/no-unsafe-member-access": "error",
      },
    },
    // The launcher, operator commands and fixture programs write to the terminal.
    {
      files: [
        "bin/pi-hand.mjs",
        "windows/start.mjs",
        "scripts/setup-dev.ts",
        "scripts/pack-npm.mjs",
        "scripts/check-lifecycle.mjs",
        "tests/*.ts",
        "tui/main.ts",
        "tui/login.ts",
        "tui/self-update.ts",
      ],
      rules: { "no-console": ["error", { allow: ["log", "error"] }] },
    },
  ],
  rules: {
    ...cloudflare.rules,
    // Bun 1.5 implements the rule but not allowMixedPromiseArrays.
    "@typescript-eslint/await-thenable": "error",
    "max-lines": [
      "error",
      { max: 500, skipBlankLines: true, skipComments: true },
    ],
    "max-lines-per-function": [
      "error",
      { max: 60, skipBlankLines: true, skipComments: true },
    ],
    complexity: ["error", 12],
    "max-depth": ["error", 3],
  },
};
