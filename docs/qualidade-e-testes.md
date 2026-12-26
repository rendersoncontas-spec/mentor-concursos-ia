# Qualidade e testes — prática do projeto

Documento da Fase A4 (estética e qualidade). Vale para código e testes novos;
testes existentes não são apagados nem reescritos só por gosto — quando um
teste antigo travar detalhe sem necessidade, ele é ajustado na mesma mudança
que mexer no comportamento, preservando a garantia que ele protegia.

## ESLint: severidade é decisão, não ruído

A configuração (`eslint.config.mjs`) documenta cada severidade no próprio
arquivo. Resumo do critério:

- **Regra que pega bug = `error`.** Hooks (`rules-of-hooks`,
  `set-state-in-effect`), `no-undef`, `no-unused-vars`, `no-explicit-any`,
  `eqeqeq`. Não se rebaixa nem se suprime para calar o relatório: corrige-se
  na causa (derivar na renderização, dependência correta, cleanup) ou, se a
  correção mudaria comportamento, registra-se o motivo e a fila fica visível.
- **Regra de estilo/legibilidade com fila conhecida = `warn` documentado.**
  Hoje: `no-nested-ternary` e `@typescript-eslint/no-non-null-assertion`.
  Continuam aparecendo no lint (a fila é visível e cobrável em review), mas
  não bloqueiam nem escondem os erros de verdade. Ao tocar num arquivo,
  corrija o trivial; não crie ocorrência nova sem necessidade.
- **`no-console` por escopo.** Cliente: só `warn`/`error` (log de erro
  legítimo); `log`/`info`/`debug` em componente é ruído. Servidor (route
  handlers, actions, infraestrutura, perf, instrumentation): `log`/`info`
  também são log legítimo de observabilidade. CLI/scripts e testes: a saída
  no terminal é a interface/diagnóstico. `console.debug` é `warn` em todo
  lugar — depuração não é log.
- **`no-undef` se resolve com globals corretos**, nunca desligando a regra:
  cada escopo declara o ambiente onde roda (Node para scripts, browser +
  Node para o app isomórfico). Para `.ts`/`.tsx` quem checa nome é o `tsc`.
- **Ignores só para o que não é fonte** (gerado, nativo, relatório, build).
  Esconder fonte do lint para baixar o número é proibido.

Meta permanente: o total do lint só cai por correção ou por escopo correto —
nunca por afrouxar regra que pega bug.

## Testes: travar garantia, não detalhe

### A regra

**Teste novo (inclusive wiring) trava garantia/comportamento, não classe CSS
nem texto exato sem necessidade.**

- Trave o que o usuário/sistema perde se quebrar: dado do usuário certo,
  erro que não vaza detalhe técnico, parâmetro preservado, estado que volta
  a "carregando" ao trocar a chave, ação chamada com o destino seguro.
- Não trave: nome de classe utilitária, ordem de classes, redação exata de
  uma mensagem (salvo quando a redação É o requisito), estrutura interna do
  JSX, nome de variável local. Esses detalhes mudam em qualquer ajuste
  visual e o teste vira atrito sem proteger nada.
- Prefira função pura testável a ler o código-fonte. Quando a garantia mora
  num componente sem infraestrutura de renderização nos testes, extraia a
  lógica pura (mensagem, URL, derivação de estado) e teste-a; o wiring, se
  necessário, trava só a ligação (import/uso), não a apresentação.

### Exceção justificada no próprio teste

Quando travar texto/classe exata for realmente a garantia — por exemplo,
texto legal/de segurança que não pode mudar, selo exigido, ou contrato com
terceiro — a exceção é escrita **no próprio teste**, junto da asserção:
qual é o requisito e por que ele exige o texto/classe exatos. Sem essa
justificativa, review deve pedir a troca por asserção de comportamento.

Exemplo de justificativa aceitável:

```ts
// Exceção à regra de não travar texto exato: a frase abaixo é o aviso
// exigido para não afirmar instalação que o navegador não confirmou
// (UX-PWA-01); mudar a redação muda a garantia, por isso o texto é travado.
```

### Correção de hook exige garantia

Toda correção de `set-state-in-effect`/`exhaustive-deps` vem com teste da
garantia preservada (ou garantia existente que já a cubra, citada na
mudança). Se corrigir mudaria comportamento observável, não corrija em
silêncio: deixe o apontamento, registre o motivo e o que precisaria ser
decidido.

## Cores: token do tema, não paleta crua

Ao tocar num arquivo, migre cor de paleta crua (`amber-*`, `emerald-*`,
hex solto) para o token semântico do tema (`text-warning`, `text-success`,
`text-destructive`, `text-primary`, `bg-muted` etc. — ver
`src/app/globals.css` e `docs/design-system/`). Token adapta claro/escuro e
mantém contraste revisado; paleta crua com variante `dark:` manual é sinal
de migração pendente. Exceções legítimas: cor de marca de terceiro (logo)
e cor de dado/categoria definida pelo usuário — nesses casos, comente no
código por que não é token.

## Wiring textual congelado (ratchet, fase 4 — 25/12/2026)

Teste `*.wiring.test.ts` lê o código-fonte e trava texto/classe/ligação.
Boa parte dos existentes é justificada (sem harness de renderização, a
garantia mora em componente/action que depende de Supabase, ou em
migração SQL que não roda no unitário), mas wiring novo virou reflexo.

- **Teto histórico: 88 arquivos** (`src/application/wiring-ratchet.test.ts`
  lista todos). Wiring novo só entra na allowlist `NOVOS_COM_MOTIVO`, com
  motivo próprio explicando por que comportamento (função pura, action
  com mock) ou E2E não cobre a garantia. Sem motivo, o teste falha.
- Wiring textual novo **precisa** do nome `*.wiring.test.ts` — é assim que
  o ratchet enxerga. Wiring disfarçado com outro nome é proibido em
  review; os legados sem esse nome (ex.: `sidebar-compacta.test.ts`)
  devem ser convertidos/renomeados oportunisticamente, sem quebrar.
- Ao converter ou remover um wiring histórico, apague a linha da
  allowlist na mesma mudança: entrada obsoleta falha, o teto só desce.
- Conversões da fase 4 (texto exato removido, comportamento/ligação
  mínima no lugar): `concurso-catalog.wiring.test.ts`,
  `fase3b-simulados-view.wiring.test.ts` e
  `ranking-podium-avatar.wiring.test.ts` (neste, a parte SQL fica:
  migração não é executável no unitário).

## Nenhum teste órfão

`src/application/test-registry.test.ts` inventaria o projeto inteiro:
`*.test.mts`/`*.test.cts`/`*.spec.mts` em qualquer lugar, `*.test.ts`
fora de `src/` e `*.spec.ts` fora de `e2e/specs/` falham o `npm test`
porque nenhum runner os executa. Foi assim que o
`admin-security-a1-3.test.mts` ficou meses sem rodar até ser renomeado
para `.test.ts` na fase 4. Unitário novo nasce em `src/**/*.test.ts`;
E2E novo nasce em `e2e/specs/*.spec.ts`.

## Detector de órfãos e código morto

`src/application/orphan-detector.test.ts` (frente C, 26/12/2026, sem
dependência nova) roda no `npm test` e no CI e falha quando aparece:

- arquivo de `src/` inalcançável a partir dos entrypoints reais (rotas e
  metadata files do Next, proxy, instrumentation, Server Actions com
  `"use server"`, testes, e2e, scripts e configs);
- arquivo vivo só pelos testes (testado, mas nunca ligado no app) —
  suporte de teste mora em `src/lib/testing/` ou entra na allowlist;
- dependência declarada sem uso por import/config/script/CI/hook, ou
  import de pacote não declarado (fantasma por transitividade);
- asset de `public/` sem referência em código de produção, config ou
  migração (teste/e2e citando não mantém vivo);
- script manual (`scripts/`, `*.bat`, `*.ps1`, `seed-*.mjs`) sem
  justificativa registrada no detector.

Allowlist do detector é dívida visível: cada entrada tem motivo e o
teste falha se ela ficar obsoleta — ao limpar o item, apague a linha na
mesma mudança. `docs/**` (relatórios e `docs/sql-legado/`) e
`supabase/migrations/` são histórico: referência em doc não mantém
código, asset ou dependência vivos. Remover dependência é sempre
`npm uninstall <pacote>` (package.json e package-lock juntos); editar
só o package.json dessincroniza o lock e quebra o `npm ci` do CI.

## Verificação: vigia local, CI e cadência do E2E

- **Vigia local** (`iniciar-vigia.bat` → `vigia-testes.ps1`): ao detectar
  mudança de código, espera 20 s de silêncio e roda testes, tipos, lint
  e build, gravando em `resultado-testes-p0.txt`. É a verificação de
  todo dia; não rode teste na mão em fase atrás de fase.
- **CI** (`.github/workflows/ci.yml`, desde a fase 4): push/PR na `main`
  roda lint, unitários, tipos e build com env pública fictícia — sem
  segredo, sem deploy. Deploy continua sendo o `publicar_mentor.bat`
  (commit + push na `main` → Vercel), só com o sim do Renderson.
- **E2E (Playwright) não roda no vigia nem em todo push** — é pesado
  (~9 min local). Cadência: rodar **antes de publicar mudança de
  tela/layout** e na **revisão semanal**, local (`npm run test:e2e`) ou
  pelo CI manual (`workflow_dispatch`, job `e2e`). Spec nova de tela
  entra nessa cadência; detalhe em `docs/e2e-browser-testing.md`.
  Mudança só numa tela pode rodar a spec dela antes da leva completa,
  ex.: `npx playwright test e2e/specs/simulados.spec.ts` (cobre o
  lançamento rápido de simulado: molde do último do aluno, qualquer
  concurso/banca, duplo clique sem duplicar e estado sem anterior).
  Quem edita pelo PC pareado sem terminal não roda E2E na mão: deixa a
  spec consistente e registra que ela entra na cadência acima.
- Node: `engines` pede `>=20.9` (exigência do Next 16) e npm `>=10`
  (lockfile v3); o CI fixa Node 22 LTS. `packageManager` exato ficou de
  fora de propósito: sem registrar a versão exata do npm da máquina, o
  campo só faria o corepack baixar outra versão.
