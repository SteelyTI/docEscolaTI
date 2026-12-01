# Scanner IA

[← Início](../README.md)

Serviço de visão computacional (FastAPI + ONNX Runtime / DirectML + PaddleOCR + FAISS) que identifica o hardware pelas fotos do anúncio e gera o laudo técnico automático.

<img src="assets/exemplo-auto-anotacao-vlm.jpg" width="420" alt="Placa-mãe com componentes detectados e rotulados automaticamente">

*Exemplo da auto-anotação usada para montar o dataset de treino.*

---

## Repositórios e Artefatos Oficiais

Para manter o monorepo leve no GitHub, os pesos binários (`.onnx`, `.pt`, `.npz`) e o dataset bruto ficam hospedados externamente:

| Artefato | Localização Oficial | O que contém |
|---|---|---|
| **Pesos ONNX / PyTorch / Centroides** | [Hugging Face — `FabriThomas/SteelyScanner`](https://huggingface.co/FabriThomas/SteelyScanner) | `ocr/ch_PP-OCRv4_rec_server.onnx`, `trained_v3/` (YOLO11s + Hierarquia), `trained_v4/` e especialistas (`chassis`, `cpu`, `mobo`, `psu`, `ram`, `storage`) |
| **Repositório de Treino & Harvesting** | [GitHub — `FabriThomas/steelyScanner`](https://github.com/FabriThomas/steelyScanner) | Notebooks Colab A100, pipelines de coleta, auto-anotação VLM, benchmarks e relatórios completos |
| **Dataset Curado (Documentação)** | [`DATASET_RELEASE_README.md`](DATASET_RELEASE_README.md) | Estrutura das 2.119 imagens WebP sem EXIF, crops, `run_6_manifest.jsonl` e benchmark `test_unseen_wild` (24 fotos reais) |
| **Arquitetura & Model Card** | [`STEELY_VISION_ARCHITECTURE.md`](STEELY_VISION_ARCHITECTURE.md) · [`docs/STEELY_SCANNER_MODEL_CARD.md`](docs/STEELY_SCANNER_MODEL_CARD.md) | Decisões técnicas, métricas de avaliação e roadmap de sprints |

---

## Como funciona

1. **Detecção** — localiza os componentes na foto (detector YOLO11s).
2. **Classificação hierárquica** — do geral ao específico (níveis L0 a L4: categoria, linha, série...).
3. **Identificação do modelo exato** — busca vetorial com FAISS / sub-centroides `K=5` (nível L5).
4. **Leitura da etiqueta** — OCR (`ch_PP-OCRv4_rec_server.onnx`) + correção fuzzy (`ocr_autocorrect.py`).
5. **Decisão por confiança** ([ADR-12](../02-adrs/md/ADR-12_Limiar_de_Confianca_do_Scanner.md)):

| Confiança | O que acontece |
|---|---|
| `>= 80%` | Anúncio preenchido automaticamente (`+20 moedas`) |
| `50% – 79%` | O vendedor escolhe entre as 3 hipóteses mais prováveis (`+20 moedas`) |
| `< 50%` ou falha | Preenchimento manual, e a foto vai para curadoria (`0 moedas`) |

---

## Como Rodar Localmente

```bash
# 1. Instalar dependências
pip install -r scanner/requirements.txt huggingface_hub

# 2. Baixar os pesos ONNX/PyTorch direto do Hugging Face
python scanner/scripts/download_hf_models.py

# 3. Subir o microserviço (porta 8000)
python scanner/live_scanner_server.py
```

---

## Decisões que se aplicam aqui

| ADR | Assunto |
|---|---|
| [ADR-01](../02-adrs/md/ADR-01_Motor_do_Scanner_IA.md) | Arquitetura e motor de visão computacional |
| [ADR-12](../02-adrs/md/ADR-12_Limiar_de_Confianca_do_Scanner.md) | Limiar de confiança |
| [ADR-11](../02-adrs/md/ADR-11_Armazenamento_de_Imagens.md) | Armazenamento de imagens (sem EXIF/GPS) |
| [ADR-27](../02-adrs/md/ADR-27_Captura_e_Compressao_de_Imagem.md) | Captura e compressão no celular |
