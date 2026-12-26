# Catálogo de concursos — tópicos detalhados dos modelos

O Mentor é para qualquer usuário e qualquer concurso. O catálogo
(`src/domain/concursos/concurso-catalog.ts`) guarda **modelos** de
concurso; nenhum modelo é padrão nem privilegiado fora do catálogo
(home, meta e simulado não assumem concurso nem banca).

## Estrutura genérica (vale para qualquer modelo)

- Tipos e resolução: `src/domain/concursos/concurso-template-topics.ts`.
  Um modelo pode declarar `topicsByDiscipline` (tópicos por nome global
  da disciplina), `foreignLanguageTopics` (uma lista por idioma, quando
  há escolha de língua estrangeira) e `topicsSource` (**obrigatória**
  para cadastrar tópicos: edital oficial, item e data; URL oficial
  quando houver). Sem fonte verificável, o modelo declara só as
  disciplinas — tópico inventado não entra.
- Cada tópico é `{ code, title }`: `code` é a numeração do edital
  (ex.: `"4.1"`) e `title` é o texto do item sem a numeração. A
  exibição junta os dois (`"4.1 Emprego de elementos…"`).
- Seed/merge: `src/application/concursos/concurso-template-topics.ts`.
  Ao criar um concurso pelo modelo, duplicar ou aplicar o modelo a um
  concurso já existente (menu do concurso em **Meus concursos →
  Aplicar tópicos de um modelo**), os tópicos entram no `customEdital`
  **daquele** concurso, via CAS de `main_study_source`
  (`main-study-source-cas.ts`).

### Garantias

- **Idempotente**: id determinístico `<modelo>:<disciplina>:<código>`
  (com o idioma no meio na língua estrangeira). Reaplicar não duplica.
- **Não apaga progresso**: tópicos existentes (do modelo ou do aluno),
  estatísticas e ordem ficam; só entra o que falta, no fim de cada
  disciplina. Item que o aluno já cadastrou manualmente com o mesmo
  título não é duplicado. O progresso marcado
  (`edital_topic_progress`, escopado por usuário + concurso + tópico)
  não é tocado.
- **Isolado por concurso**: nada é copiado entre concursos; a mesma
  disciplina global em dois concursos tem vínculos e editais distintos.
- **Troca de idioma**: na língua estrangeira, saem só os tópicos do
  modelo da variante antiga e entram os do idioma novo; tópicos do
  aluno nessa disciplina ficam.
- **Sem migração**: usa o JSON `customEdital` existente.

## Modelo cadastrado: PRF 2021

- Dados: `src/domain/concursos/prf-2021-edital-topics.ts` (único arquivo
  específico deste modelo).
- **Fonte**: Edital Concurso PRF nº 1, de 18/01/2021 (Cebraspe), item
  24.2.1, já com a retificação do Edital Concurso PRF nº 2, de
  26/01/2021 (Legislação de Trânsito — lista de resoluções do CONTRAN —
  e Direito Penal). Fonte oficial da retificação:
  https://cdn.cebraspe.org.br/concursos/PRF_21/arquivos/ED_2_PRF_2021_RETIFICACAO.PDF
  Conferido item a item em 26/12/2026 (verticalizados do Tec Concursos
  e do Nominato idênticos; trechos retificados conferidos no PDF
  oficial).
- **234 tópicos** nas 14 disciplinas (História não é matéria da PRF):
  Língua Portuguesa 25 · Língua Estrangeira 2 (só o idioma escolhido) ·
  Raciocínio Lógico-Matemático 25 · Informática 13 · Física 9 · Ética e
  Cidadania 14 · Geopolítica 10 · Legislação de Trânsito 3 (o item 3 é
  um tópico só, com a lista completa de resoluções CONTRAN, como no
  edital) · Direito Administrativo 41 · Direito Constitucional 28 ·
  Direito Penal 29 · Direito Processual Penal 19 · Legislação Especial
  12 · Direitos Humanos 4.
- Cada item/subitem numerado do edital é um tópico, inclusive os itens
  "pai" (como no edital verticalizado). Nada foi resumido ou dividido.

## Como adicionar outro modelo com tópicos

1. Transcrever os itens do edital oficial (com retificações) para um
   arquivo de dados próprio, citando a fonte no cabeçalho.
2. Declarar o modelo em `concurso-catalog.ts` com `topicsSource` +
   `topicsByDiscipline` (e `foreignLanguageTopics` se houver escolha
   de idioma).
3. Testes de contagem por disciplina e da fonte, no padrão de
   `concurso-catalog.test.ts`. O seed, o merge, a tela e o progresso já
   funcionam sem código novo.
