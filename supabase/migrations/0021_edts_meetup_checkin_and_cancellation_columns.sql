-- =============================================================================
-- Migration 0021: Colunas de Check-in e Cancelamento em escrow.meetups
-- =============================================================================
-- Atende a EDTS-416 (Tela 027 Encontro / POST /meetups/{id}/check-in e
-- cancelamento de encontro) sem alterar nenhuma coluna existente.
-- =============================================================================

ALTER TABLE escrow.meetups
    ADD COLUMN IF NOT EXISTS buyer_checked_in_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS seller_checked_in_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cancelled_at         TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cancelled_by         UUID REFERENCES public.users(id),
    ADD COLUMN IF NOT EXISTS cancellation_reason  TEXT;

NOTIFY pgrst, 'reload schema';
