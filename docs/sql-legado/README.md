# SQL legado — índice

Organizado na fase 4 (qualidade, 25/12/2026): os scripts SQL soltos da
raiz e de `docs/` foram **movidos** para cá, sem apagar histórico e sem
renomear arquivo. São scripts manuais antigos (ago–set/2026, sprints,
auditorias, correções pontuais e seeds) de antes de o banco passar a ser
gerido por migrações versionadas.

**Não execute nada daqui sem ler antes.** O estado atual do banco é
definido por `supabase/migrations/` (e seeds em `supabase/seeds/`).
Estes arquivos são registro histórico do que já foi aplicado à mão no
SQL Editor; rodar de novo pode desfazer correções posteriores (RLS,
políticas e RPCs evoluíram nas fases 1–3 de dez/2026).

## De onde veio cada grupo

| Origem | Arquivos |
|---|---|
| Raiz do projeto (7) | `check_columns.sql`, `check_policies.sql`, `fix-delete.sql`, `liberar-exclusao.sql`, `seed-materias.sql`, `update-user-disciplines.sql`, `user-dashboard-layouts.sql` |
| `docs/` (50) | todos os demais `*.sql` desta pasta: `admin-*`, `audit-*`, `backfill-*`, `cleanup-*`, `database-audit.sql`, `diagnose-*`, `discipline-colors.sql`, `edital-importer.sql`, `ensure-*`, `fix-*`, `import-*`, `public-study-profile-rpc.sql`, `ranking-*`, `replan-*`, `seed-questoes-simulados.sql`, `simulados-audit.sql`, `sprint*.sql`, `study-*.sql`, `topic-*.sql`, `user-notes-table.sql` |

Total: 57 arquivos `.sql` + este índice.

## Referências atualizadas na mudança

- `docs/ADMIN-MODERATION-GUIDE.md` apontava para
  `docs/admin-moderation-migration.sql`; agora aponta para
  `docs/sql-legado/admin-moderation-migration.sql`.
- Se algum teste ou documento citar um caminho antigo (`docs/<nome>.sql`
  ou `<nome>.sql` na raiz), o arquivo é o de mesmo nome nesta pasta —
  atualize a referência em vez de voltar o arquivo para o lugar antigo.

## Regra daqui para frente

- Mudança de banco nova = migração em `supabase/migrations/`, nunca
  script solto na raiz ou em `docs/`.
- Script manual de diagnóstico que valha guardar entra nesta pasta, com
  uma linha neste índice dizendo quando e para quê foi usado.
