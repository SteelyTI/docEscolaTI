-- =============================================================================
-- Steely Platform — Schema Snapshot do Projeto Supabase "Escola de TI"
-- Project Reference ID: yrbemlwmmyeqfwzjaksr (us-east-2)
-- Dashboard: https://supabase.com/dashboard/project/yrbemlwmmyeqfwzjaksr
-- Extraido ao vivo via information_schema / pg_tables em 30/11/2026
-- Escopo: Modulo inicial de Chat, Ofertas e Agendamento presencial (6 tabelas)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.usuarios (
    id SERIAL PRIMARY KEY,
    nome VARCHAR,
    email VARCHAR
);

CREATE TABLE IF NOT EXISTS public.ofertas (
    id SERIAL PRIMARY KEY,
    titulo VARCHAR,
    status_oferta VARCHAR,
    vendedor_id INTEGER REFERENCES public.usuarios(id)
);

CREATE TABLE IF NOT EXISTS public.salas_chat (
    id SERIAL PRIMARY KEY,
    oferta_id INTEGER REFERENCES public.ofertas(id),
    comprador_id INTEGER REFERENCES public.usuarios(id),
    vendedor_id INTEGER REFERENCES public.usuarios(id),
    criado_em TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.mensagens (
    id SERIAL PRIMARY KEY,
    sala_id INTEGER REFERENCES public.salas_chat(id),
    remetente_id INTEGER REFERENCES public.usuarios(id),
    texto TEXT,
    enviado_em TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.janelas_disponibilidade (
    id SERIAL PRIMARY KEY,
    vendedor_id INTEGER REFERENCES public.usuarios(id),
    data_hora_inicio TIMESTAMP WITHOUT TIME ZONE,
    status_slot VARCHAR
);

CREATE TABLE IF NOT EXISTS public.agendamentos (
    id SERIAL PRIMARY KEY,
    sala_id INTEGER REFERENCES public.salas_chat(id),
    slot_id INTEGER REFERENCES public.janelas_disponibilidade(id),
    status_agendamento VARCHAR,
    token_qr_code VARCHAR,
    agendado_em TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
);
