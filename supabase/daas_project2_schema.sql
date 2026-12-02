-- Schema standalone para o Projeto 2 do Supabase (steely-daas) — ADR-04, ADR-08, ADR-16
-- Base fisicamente segregada do Core: recebe apenas agregados anonimizados com k >= 30 e >= 3 vendedores.
-- Idempotente: seguro para reexecução no SQL Editor do Projeto 2.

CREATE SCHEMA IF NOT EXISTS daas;

REVOKE ALL ON SCHEMA daas FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA daas TO service_role;

CREATE TABLE IF NOT EXISTS daas.market_indicators (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    category_slug VARCHAR(60) NOT NULL,
    aggregation_level VARCHAR(20) NOT NULL
        CHECK (aggregation_level IN ('MODEL', 'FAMILY', 'MANUFACTURER', 'CATEGORY')),
    subject_key VARCHAR(150) NOT NULL,
    macro_region VARCHAR(40) NOT NULL DEFAULT 'BRASIL_CONSOLIDADO',
    reference_month CHAR(7) NOT NULL,
    -- Restrições estruturais de k-anonimato (ADR-04): nunca armazena k < 30 ou < 3 vendedores
    sample_k INT NOT NULL CHECK (sample_k >= 30),
    distinct_sellers INT NOT NULL CHECK (distinct_sellers >= 3),
    avg_price_cents BIGINT NOT NULL CHECK (avg_price_cents >= 0),
    median_price_cents BIGINT NOT NULL CHECK (median_price_cents >= 0),
    reuse_rate_pct NUMERIC(5, 2) NOT NULL DEFAULT 100.00,
    is_synthetic_demo BOOLEAN NOT NULL DEFAULT FALSE,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_daas_indicator_slice
        UNIQUE (category_slug, aggregation_level, subject_key, macro_region, reference_month)
);

CREATE TABLE IF NOT EXISTS daas.reports_catalog (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    reference_month CHAR(7) NOT NULL,
    total_slices INT NOT NULL CHECK (total_slices >= 0),
    min_k_enforced INT NOT NULL DEFAULT 30 CHECK (min_k_enforced >= 30),
    min_sellers_enforced INT NOT NULL DEFAULT 3 CHECK (min_sellers_enforced >= 3),
    is_synthetic_demo BOOLEAN NOT NULL DEFAULT FALSE,
    generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daas_indicators_lookup
    ON daas.market_indicators (reference_month DESC, category_slug, macro_region);

ALTER TABLE daas.market_indicators ENABLE ROW LEVEL SECURITY;
ALTER TABLE daas.reports_catalog ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE daas.market_indicators FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE daas.reports_catalog FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE daas.market_indicators TO service_role;
GRANT ALL ON TABLE daas.reports_catalog TO service_role;

-- Seed sintético opcional para demonstração em banca (ADR-04: rotulado is_synthetic_demo = TRUE).
-- Descomente se quiser popular indicadores de demonstração no Projeto 2 antes de ter 30+ vendas reais:
-- INSERT INTO daas.market_indicators (
--     category_slug, aggregation_level, subject_key, macro_region, reference_month,
--     sample_k, distinct_sellers, avg_price_cents, median_price_cents, reuse_rate_pct, is_synthetic_demo
-- ) VALUES
--     ('gpu', 'MODEL', 'RTX-3060-12GB-DEMO', 'BRASIL_CONSOLIDADO', to_char(NOW(), 'YYYY-MM'), 42, 7, 145000, 142000, 94.50, TRUE),
--     ('motherboard', 'FAMILY', 'AMD-AM4-B450-DEMO', 'BRASIL_CONSOLIDADO', to_char(NOW(), 'YYYY-MM'), 89, 24, 48000, 46000, 91.00, TRUE),
--     ('ram', 'FAMILY', 'DDR4-3200-16GB-DEMO', 'BRASIL_CONSOLIDADO', to_char(NOW(), 'YYYY-MM'), 210, 62, 24000, 23000, 98.00, TRUE)
-- ON CONFLICT (category_slug, aggregation_level, subject_key, macro_region, reference_month) DO NOTHING;
