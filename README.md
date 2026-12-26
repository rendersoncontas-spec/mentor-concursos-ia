# NomeIA (Mentor Concursos IA)

Plataforma de mentoria inteligente para concursos públicos do Brasil —
ciclo de estudos, planejamento, simulados, revisões, ranking, conquistas
e mentor com IA. Projeto privado, em produção via Vercel.

Atualizado na fase 4 de qualidade (25/12/2026). Números de teste/lint
mudam a cada leva: a fonte da verdade é o log do vigia
(`resultado-testes-p0.txt`), não este README. Baseline de referência em
25/12/2026, antes da fase 4: 3905/3905 testes, 154 apontamentos de lint.

## 🛠 Tecnologias

- **Framework:** Next.js 16 (App Router) + React 19
- **Linguagem:** TypeScript (strict completo, ver `tsconfig.json`)
- **Estilização:** Tailwind CSS v4 + componentes no padrão shadcn/ui
- **Formulários:** React Hook Form + Zod
- **Backend/DB:** Supabase (PostgreSQL, Auth, RLS) — migrações
  versionadas em `supabase/migrations/`
- **Node:** `>=20.9` (CI fixa Node 22 LTS), npm `>=10`, lockfile v3

## 🏗 Arquitetura

- `src/domain`: entidades e regras puras (sem importar de fora).
- `src/application`: casos de uso e Server Actions.
- `src/infrastructure`: Supabase e integrações externas.
- `src/features`: telas e hooks por funcionalidade.
- `src/app` + `src/components`: rotas (App Router) e design system.
- `src/lib`, `src/hooks`, `src/config`, `src/utils`: apoio compartilhado.

Scripts SQL antigos (antes das migrações versionadas) ficam em
`docs/sql-legado/` com índice próprio — registro histórico, não executar
sem ler. Mudança de banco nova é migração em `supabase/migrations/`.

## 🚀 Como executar

```bash
npm ci          # instalação reprodutível pelo package-lock
npm run dev     # http://localhost:3000
```

Variáveis de ambiente: crie `.env.local` a partir do que
`src/config/env.ts` exige (`NEXT_PUBLIC_SUPABASE_URL` e
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, mais as chaves de servidor que cada
funcionalidade usa). Nunca commite `.env*`.

## ✅ Verificação (vigia, CI, E2E)

```bash
npm test            # unitários (node:test via tsx, glob src/**/*.test.ts)
npm run typecheck   # tsc --noEmit
npm run lint        # ESLint (severidades documentadas em eslint.config.mjs)
npm run build       # build de produção
npm run test:e2e    # Playwright + axe (pesado, ~9 min)
```

- **Vigia local:** `iniciar-vigia.bat` deixa uma janela aberta que, ao
  detectar mudança de código, espera 20 s de silêncio e roda testes,
  tipos, lint e build sozinho, gravando em `resultado-testes-p0.txt`.
  É a verificação do dia a dia.
- **CI:** `.github/workflows/ci.yml` roda lint, unitários, tipos e build
  em push/PR para a `main`, com env pública fictícia e nenhum segredo.
  Não faz deploy.
- **E2E:** não roda no vigia nem em todo push. Cadência: antes de
  publicar mudança de tela/layout e na revisão semanal — local ou pelo
  CI manual (`workflow_dispatch`). Detalhe em
  `docs/e2e-browser-testing.md`.
- **Política de testes:** `docs/qualidade-e-testes.md` — teste trava
  garantia/comportamento, wiring textual congelado por ratchet
  (`src/application/wiring-ratchet.test.ts`) e nenhum teste órfão fora
  dos runners (`src/application/test-registry.test.ts`).

## 📦 Publicar

Publicação é manual e do Renderson: `publicar_mentor.bat` confere tipos,
faz o build, cria o commit e dá push na `main`; a Vercel faz o deploy a
partir do push. Aguarde a Vercel mostrar "Ready" antes de testar em
produção. Migração de banco, quando houver, é aplicada separadamente e
na janela combinada com a publicação do código que depende dela.

## 📲 PWA / Offline

- Manifest instalável (`src/app/manifest.ts`) + ícones em `public/`.
- Offline via IndexedDB (`nomeia-offline`) + fila de sincronização com
  `operationId`.
- **Não há Service Worker**: não chamar de "offline completo via SW".
- Detalhes em `docs/release-readiness.md` e `docs/release-notes-g1.md`.

## 📄 Licença

Projeto privado.
