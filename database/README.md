# Banco de dados

[← Início](../README.md)

Scripts SQL, migrations oficiais e snapshots de schemas dos projetos Supabase do Steely.

| | |
|---|---|
| **Tecnologia** | PostgreSQL 15+ gerenciado pelo Supabase |
| **Projeto 1 — Core (`steely-core`)** | `pgcesickiyritaurcfkv` (`sa-east-1`) — Schemas `public`, `private`, `escrow`, `audit`, `esg`, `daas`, PostGIS, `pg_cron`, `pg_net` e RLS ativo em 100% das tabelas |
| **Projeto Auxiliar (`Escola de TI`)** | `yrbemlwmmyeqfwzjaksr` (`us-east-2`) — Schema inicial de Chat, Ofertas e Agendamentos (`public`: 6 tabelas) |

No celular, o cache offline usa SQLite pelo expo-sqlite (a ADR-23 previa WatermelonDB; veja o Adendo 1 da [ADR-23](../02-adrs/md/ADR-23_Offline_First.md)) — ver [mobile/](../mobile/).

---

## Migrations & Snapshots Versionados

### 1. Migrations Oficiais do Projeto Core (`supabase/migrations/`)
- [`0001_edts_378_core_public_private.sql`](../supabase/migrations/0001_edts_378_core_public_private.sql) — Setup Supabase Core, PostGIS/pgcrypto, schemas `public` e `private` (17 tabelas + RLS)
- [`0002_edts_376_ofertas_leiloes_chat_storage.sql`](../supabase/migrations/0002_edts_376_ofertas_leiloes_chat_storage.sql) — Ofertas, Leilões, Chat Cego e 3 Buckets Privados (`offers-media`, `disputes-laudos`, `chat-attachments`)
- [`0003_edts_412_escrow_coin_ledger_place_bid.sql`](../supabase/migrations/0003_edts_412_escrow_coin_ledger_place_bid.sql) — Schema `escrow`, `coin_ledger` append-only com FIFO 12m e `private.place_bid()` (Anti-Sniping 3 min)
- [`0004_sprint15_011_audit_sha256_arbitragem_lgpd.sql`](../supabase/migrations/0004_sprint15_011_audit_sha256_arbitragem_lgpd.sql) — Schema `audit` (cadeia SHA-256), Dupla Aprovação `> R$ 500` e Anonimização LGPD 30d
- [`0005_sprint14_017_esg_daas_pg_cron_outbox.sql`](../supabase/migrations/0005_sprint14_017_esg_daas_pg_cron_outbox.sql) — Schema `esg`, `daas` (`k >= 30`, `>= 3` vendedores), 5 jobs `pg_cron` e `private.outbox_events`

### 2. Snapshot do Projeto Supabase `Escola de TI` (`yrbemlwmmyeqfwzjaksr`)
- [`supabase_escola_de_ti_yrbemlwmmyeqfwzjaksr.sql`](supabase_escola_de_ti_yrbemlwmmyeqfwzjaksr.sql) — DDL das 6 tabelas ativas no schema `public` (`usuarios`, `ofertas`, `salas_chat`, `mensagens`, `janelas_disponibilidade`, `agendamentos`).

---

## Decisões que se aplicam aqui

| ADR | Assunto |
|---|---|
| [ADR-08](../02-adrs/md/ADR-08_Banco_Principal.md) | Banco principal |
| [ADR-09](../02-adrs/md/ADR-09_Onde_Fica_a_Autorizacao.md) | Autorização no banco (RLS e funções) |
| [ADR-10](../02-adrs/md/ADR-10_Ledger_de_Moedas.md) | Ledger de moedas |
| [ADR-11](../02-adrs/md/ADR-11_Armazenamento_de_Imagens.md) | Armazenamento de imagens (Supabase Storage) |
| [ADR-04](../02-adrs/md/ADR-04_Anonimizacao_e_Agregacao_do_DaaS.md) | k-anonimato no DaaS |
| [ADR-05](../02-adrs/md/ADR-05_Trilha_de_Auditoria_Imutavel.md) | Retenção e imutabilidade dos logs |

## Modelo de dados

O DER do modelo atual (66 tabelas) está em [DER_Modelo_de_Dados.md](../01-planejamento/DER_Modelo_de_Dados.md). A versão de junho/2026, do produto anterior, está em [docs/historico/diagramas](../docs/historico/diagramas/).
