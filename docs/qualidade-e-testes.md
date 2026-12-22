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
