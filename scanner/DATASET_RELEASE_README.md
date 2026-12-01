# Steely Hardware Vision Dataset (Curated Real Release)

Dataset de componentes de hardware de computador usados coletado e curado para o projeto **Steely Scanner IA** (Escola de TI · UniCesumar).

## Estrutura
- `images/`: 2.119 imagens reais base em formato WebP (EXIF removido, filtro Laplaciano >= 35.0).
- `crops/`: Recortes de componentes extraídos por categoria e ângulo.
- `sorted/`: Imagens organizadas por categoria e fabricante (`gpu`, `cpu`, `motherboard`, `ram`, `psu`, `case_pc`, etc.).
- `manifests/run_6_manifest.jsonl`: Manifesto de anotações Schema V4 (bounding boxes, taxonomia L1-L4 e qualidade de cena).
- `test_unseen_wild/`: 24 fotos reais não vistas utilizadas no benchmark de campo.

## Governança & Privacidade
- Metadados EXIF/GPS removidos na ingestão.
- Amostras de descarte/screenshots (`trash/`) e logs internos foram excluídos deste pacote.
- Uso acadêmico e de pesquisa (MIT / Escola de TI UniCesumar).
