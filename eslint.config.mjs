import js from "@eslint/js"
import tseslint from "typescript-eslint"
import nextPlugin from "@next/eslint-plugin-next"
import reactPlugin from "eslint-plugin-react"
import hooksPlugin from "eslint-plugin-react-hooks"

// ─────────────────────────────────────────────────────────────────────────────
// Fase A4 (qualidade) — lint sem ruído, sem esconder bug.
//
// Princípio: regra que pega BUG continua `error` (hooks, unused-vars, any,
// eqeqeq, no-undef). Regra de ESTILO/legibilidade com fila grande vira `warn`
// documentado: continua visível no relatório, mas não bloqueia nem mascara os
// erros de verdade no meio de dezenas de ocorrências conhecidas. Nada aqui
// desliga regra de bug; escopos (CLI/servidor/teste) só ajustam `no-console`
// e os globals do ambiente onde o arquivo realmente roda.
//
// Mudanças de severidade nesta fase (antes → depois, e por quê):
//  - no-nested-ternary: error → warn. Legibilidade, não bug; ~47 ocorrências
//    conhecidas. Corrigir onde trivial ao tocar no arquivo; o warn mantém a
//    fila visível sem travar o resto.
//  - @typescript-eslint/no-non-null-assertion: error → warn. O `!` pode
//    esconder null real, então NÃO desliga; mas com TS strict + testes a fila
//    (~37) é de revisão pontual, não de bloqueio. Novo uso deve ser evitado
//    (preferir guarda/early-return); o warn cobra isso em review.
//  - no-console: continua warn (allow warn/error) no cliente. Escopos abaixo
//    liberam o log legítimo (CLI é a interface do script; servidor loga para
//    observabilidade; teste loga diagnóstico). `console.debug` segue warn em
//    todo lugar: é ruído de depuração, não log.
//  - no-undef: continua error (pega typo/renomeação). Os ~21 apontamentos
//    eram de CONFIGURAÇÃO: faltavam os globals de Node (process/console/
//    require) nos scripts .mjs/.js e o padrão de arquivos nem incluía .mjs/
//    .cjs. Resolvido com globals corretos por escopo, sem afrouxar a regra.
//  - react-hooks/*: severidades do recommended mantidas e explicitadas
//    (rules-of-hooks e set-state-in-effect = error; exhaustive-deps = warn,
//    como o plugin define). Hook é comportamento: não se rebaixa para calar.
// ─────────────────────────────────────────────────────────────────────────────

// Globals sem dependência nova: listas mínimas do que o projeto usa.
// (O pacote `globals` não é dependência direta; importar transitivo seria frágil.)
const nodeGlobals = {
  process: "readonly",
  console: "readonly",
  Buffer: "readonly",
  __dirname: "readonly",
  __filename: "readonly",
  require: "readonly",
  module: "readonly",
  exports: "readonly",
  setTimeout: "readonly",
  clearTimeout: "readonly",
  setInterval: "readonly",
  clearInterval: "readonly",
  setImmediate: "readonly",
  clearImmediate: "readonly",
  queueMicrotask: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
  fetch: "readonly",
  TextEncoder: "readonly",
  TextDecoder: "readonly",
  crypto: "readonly",
}

const browserGlobals = {
  window: "readonly",
  document: "readonly",
  navigator: "readonly",
  location: "readonly",
  history: "readonly",
  localStorage: "readonly",
  sessionStorage: "readonly",
  console: "readonly",
  fetch: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
  setTimeout: "readonly",
  clearTimeout: "readonly",
  setInterval: "readonly",
  clearInterval: "readonly",
  requestAnimationFrame: "readonly",
  cancelAnimationFrame: "readonly",
  matchMedia: "readonly",
  getComputedStyle: "readonly",
  alert: "readonly",
  confirm: "readonly",
  Event: "readonly",
  CustomEvent: "readonly",
  HTMLElement: "readonly",
  HTMLInputElement: "readonly",
  HTMLButtonElement: "readonly",
  HTMLFormElement: "readonly",
  File: "readonly",
  FileReader: "readonly",
  Blob: "readonly",
  FormData: "readonly",
  Headers: "readonly",
  Request: "readonly",
  Response: "readonly",
  AbortController: "readonly",
  IntersectionObserver: "readonly",
  ResizeObserver: "readonly",
  MutationObserver: "readonly",
  indexedDB: "readonly",
  crypto: "readonly",
  TextEncoder: "readonly",
  TextDecoder: "readonly",
}

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "dist/**",
      // Gerado/nativo/relatório: não é fonte do projeto, lint ali é só ruído.
      "android/**",
      "capacitor-www/**",
      "coverage/**",
      "test-results/**",
      "playwright-report/**",
      "e2e/.report/**",
      // Arquivos de configuração da raiz (next/postcss/commitlint/eslint):
      // já eram ignorados; mantido para não misturar config com fonte.
      "*.config.mjs",
      "*.config.ts",
    ],
  },
  {
    // Inclui .mjs/.cjs: antes os scripts escapavam das regras do projeto e
    // só recebiam o recommended genérico (origem dos no-undef de config).
    files: ["**/*.{js,jsx,ts,tsx,mjs,cjs}"],
    plugins: {
      react: reactPlugin,
      "react-hooks": hooksPlugin,
      "@next/next": nextPlugin,
    },
    languageOptions: {
      ecmaVersion: "latest",
      // Next é isomórfico (servidor + cliente). Para .ts/.tsx o
      // typescript-eslint já desliga no-undef (quem checa é o tsc); os
      // globals importam para .js/.jsx/.mjs/.cjs, onde no-undef é error.
      globals: { ...browserGlobals, ...nodeGlobals },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    rules: {
      // Regras nativas do React
      ...reactPlugin.configs.recommended.rules,
      ...reactPlugin.configs["jsx-runtime"].rules,
      ...hooksPlugin.configs.recommended.rules,

      // Regras nativas do Next.js
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,

      /* Hooks: comportamento, severidade do plugin explicitada (não rebaixar) */
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/set-state-in-effect": "error",
      "react-hooks/exhaustive-deps": "warn",

      /* TypeScript: bug continua error; fila de revisão vira warn (ver topo) */
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "@typescript-eslint/no-non-null-assertion": "warn",

      /* React */
      "react/self-closing-comp": "error",
      "react/jsx-no-useless-fragment": ["error", { allowExpressions: true }],
      "react/display-name": "off",

      /* Gerais */
      // Cliente: só warn/error (log de erro legítimo). log/info/debug em
      // componente é ruído — warn cobra a remoção. Servidor/CLI/teste têm
      // escopo próprio abaixo.
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "prefer-const": "error",
      "no-var": "error",
      "eqeqeq": ["error", "always"],
      // Legibilidade, fila conhecida (~47): warn documentado (ver topo).
      "no-nested-ternary": "warn",
    },
  },
  {
    // CLI/scripts: a saída no terminal É a interface (relatório, progresso,
    // erro de migration). console liberado só aqui; globals de Node e
    // sourceType corretos resolvem o no-undef sem tocar na regra.
    files: ["scripts/**/*.{js,mjs,cjs,ts}", "docs/**/*.mjs", "seed-*.mjs"],
    languageOptions: {
      sourceType: "module",
      globals: nodeGlobals,
    },
    rules: {
      "no-console": "off",
    },
  },
  {
    // Scripts CommonJS: ambiente Node/CJS. (O seed da raiz virou
    // seed-disciplines.mjs/ESM na fase 4 e entrou no escopo CLI acima.)
    files: ["**/*.cjs"],
    languageOptions: {
      sourceType: "commonjs",
      globals: nodeGlobals,
    },
    rules: {
      "no-console": "off",
    },
  },
  {
    // Servidor: log estruturado/observabilidade é legítimo (route handlers,
    // actions, infraestrutura, perf, instrumentation). debug continua warn.
    files: [
      "src/app/api/**/*.ts",
      "src/app/**/route.ts",
      "src/application/**/*.ts",
      "src/infrastructure/**/*.ts",
      "src/lib/perf/**/*.ts",
      "src/instrumentation.ts",
      "src/instrumentation-client.ts",
    ],
    rules: {
      "no-console": ["warn", { allow: ["log", "info", "warn", "error"] }],
    },
  },
  {
    // Testes (unitários e e2e): console é diagnóstico do teste, não vai para
    // produção. debug continua warn para não virar lixeira de depuração.
    files: ["**/*.test.{ts,tsx}", "e2e/**/*.ts"],
    languageOptions: {
      globals: { ...nodeGlobals, ...browserGlobals },
    },
    rules: {
      "no-console": ["warn", { allow: ["log", "info", "warn", "error"] }],
    },
  },
)
