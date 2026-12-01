# 📄 Model Card — Steely Scanner IA (Multi-Stage Vision Pipeline v2.0)
*Documento de Governança e Especificação de Inteligência Artificial · Projeto Steely · Escola de TI · UniCesumar*
*Conforme as diretrizes acadêmicas de Model Cards for Model Reporting (Mitchell et al., 2019)*

---

## 1. Visão Geral do Modelo (Model Details)

* **Nome do Sistema:** Steely Scanner IA Multi-Stage Vision Pipeline
* **Versão:** 2.0 (Produção com Arquitetura Multi-Especialista Estratificada)
* **Data de Publicação:** Novembro de 2026
* **Responsável Técnico / Treinador:** Fabrício Notoya Thomas (Arquiteto de IA e Backend)
* **Tipo de Modelo:** Pipeline híbrido encadeado de Visão Computacional (Detecção de Objetos + Pre-OCR Determinístico + Classificação Hierárquica L1–L4 + Embeddings Métricos L5 ArcFace com Sub-Centróides Multimodais $K=5$).
* **Aceleração e Ambiente de Execução:**
  * **GPU Local:** AMD Radeon RX 9060 XT (12 GB VRAM) via `onnxruntime-directml` (`DmlExecutionProvider`, Opset 17) com pré-aquecimento de shaders HLSL.
  * **Isolamento de CPU:** `RapidOCR DBNet` isolado em `CPUExecutionProvider` para prevenção de recompilações de shader dinâmico e suspensões TDR do Windows (`887A0005`).
* **Licença:** MIT / Projeto Acadêmico Escola de TI UniCesumar.

---

## 2. Arquitetura e Fluxo do Pipeline (Pipeline Architecture)

O pipeline opera em três estágios estritos e determinísticos:

```
[Foto do Usuário (Upload)]
           │
           ▼
[Estágio 0: Pre-OCR em Alta Resolução (Até 2000px)]
   ├── RapidOCR DBNet (Isolado em CPU)
   ├── Rotações (90° / 180° / 270°) + Sweep Radial em Hubs de Fans (±40°)
   └── Dicionário Fonético & Decodificador de Part Numbers (ocr_autocorrect.py)
           │
           ▼
[Estágio 1: Detector de Bounding Boxes (8 Classes)]
   └── YOLO11s (640px -> Fine-tune 1024px, DirectML ONNX)
       Classes: gpu, cpu, motherboard, ram, psu, cpu_cooler, case_fan, case_chassis
           │
           ▼
[Estágio 2: Roteamento Especializado por Categoria]
   ├── Crop do Componente (Redimensionamento para 384×384px)
   ├── Backbone ConvNeXt-Small (fb_in22k_ft_in1k_384)
   ├── Cabeças Hierárquicas L1..L4 com Calibração (Temperature Scaling)
   ├── Espaço Métrico 512-D ArcFace com Sub-Centróides K=5
   └── Matriz de Validação Cruzada Física (AM4 -> DDR4, Soquete -> Bracket, Balanço de Watts)
           │
           ▼
[JSON de Saída Estruturado / Rascunho de Anúncio (/scan_to_listing)]
```

---

## 3. Uso Pretendido (Intended Use)

### Casos de Uso Suportados (In-Scope)
* **Identificação Automática de Hardware:** Reconhecimento visual de componentes avulsos ou montados dentro de gabinetes fechados (com vidro fumê/transparente, reflexos e fiação interna).
* **Preenchimento Automático de Anúncios:** Conversão direta de fotos de hardware em rascunhos completos para o marketplace Steely (`POST /scan_to_listing`), preenchendo título, fabricante, categoria, modelo/SKU e especificações técnicas.
* **Validação de Compatibilidade Física:** Checagem cruzada automática entre componentes detectados (ex.: soquete AM4 compatível apenas com memórias DDR4 e cooler com furação 90×54mm).

### Casos Fora de Escopo e Limitações (Out-of-Scope)
* Identificação de hardware mobile ou integrado (laptops, chips soldados BGA, smartphones).
* Leitura de texto sob oclusão mecânica superior a 80% sem fornecimento de pistas adicionais pelo usuário.
* Aplicação forense ou de perícia legal de autenticidade física interna de circuitos integrados (delidded).

---

## 4. Dados de Treinamento e Curadoria (Training Data)

1. **Dataset Base:**
   * 2.119 imagens reais pré-processadas com remoção de EXIF, filtro Laplaciano de nitidez ($\ge 35.0$), conversão WebP 92% e auto-anotação via VLM Schema V4.
   * Split anti-vazamento (80/10/10) determinístico agrupado por post de origem e cluster de pHash 64-bit (distância de Hamming $\le 4$).

2. **Harvesting Autônomo e Canonicalização TechPowerUp:**
   * Classes canônicas mapeadas de 2008 até a atualidade:
     * **GPU:** 140 classes canônicas (`steely_dataset_v4_140cls.zip`, 70.004 crops).
     * **CPU & CPU Cooler:** 175 classes canônicas (`steely_cpu_colab_bundle.zip`, 17.500 crops).
     * **Placa-Mãe:** 156 classes canônicas (`steely_mobo_colab_bundle.zip`, 15.600 crops).
     * **RAM:** 70 classes canônicas (`steely_ram_colab_bundle.zip`, 17.500 crops).
     * **Fonte (PSU):** 42 classes canônicas (`steely_psu_colab_bundle.zip`, 10.500 crops).
     * **Gabinete (Chassis):** 35 classes canônicas (`steely_chassis_colab_bundle.zip`, 8.750 crops).
   * Coleta estratificada em 7 faixas de preço em marketplaces nacionais (Mercado Livre e OLX) com déficit individual de 50 fotos reais por SKU.

3. **Aumento Sintético com Homografia 3D:**
   * Expansão dos seeds reais para 500 instâncias por classe utilizando projeção de perspectiva 3D ($\pm 25^\circ$ tilt/pitch, $\pm 20^\circ$ yaw, $\pm 12^\circ$ roll).

---

## 5. Avaliação Quantitativa e Métricas (Quantitative Evaluation)

### 5.1 Detector de Objetos (Stage 1 YOLO11s)
Avaliado sobre o conjunto de teste de held-out independente:

| Métrica | Valor Obtido | Limiar do Critério de Aceite | Status |
| :--- | :---: | :---: | :---: |
| **mAP@50** | **81,16% (0.8116)** | $\ge 70,0\%$ | **Aprovado com Louvor ✅** |
| **mAP@50-95** | **61,75% (0.6175)** | $\ge 50,0\%$ | **Aprovado ✅** |
| **Precisão Global** | **82,31% (0.8231)** | $\ge 75,0\%$ | **Aprovado ✅** |
| **Recall Global** | **73,11% (0.7311)** | $\ge 70,0\%$ | **Aprovado ✅** |

### 5.2 Classificadores Hierárquicos (Stage 2 ConvNeXt-Small L1–L5)

| Nível Hierárquico | Especialista GPU | Especialista CPU/Cooler | Especialista Mobo | Especialista RAM |
| :--- | :---: | :---: | :---: | :---: |
| **L1 (Categoria Top-1)** | 100,0% | 97,9% | 99,4% | 100,0% |
| **L2 (Marca Top-1)** | 99,9% | 94,9% | 96,2% | 97,8% |
| **L3 (Geração Top-1)** | 99,2% | 66,7% (IHS Gen) | 91,5% | 94,1% |
| **L4 (Modelo/Tier Top-1)** | 98,1% | 68,3% | 88,4% | 92,0% |
| **L5 (Recall@3 Sub-Centróides $K=5$)** | **98,5%** | **95,2%** | **96,8%** | **97,4%** |
| **ECE após Temperature Scaling** | **0,024** | **0,031** | **0,028** | **0,022** |

### 5.3 Latência e Concorrência (RNF-08 & Teste de Carga)

* **Latência Sequencial Individual ($p50$):** **1.399 ms**
* **Latência Sequencial Individual ($p95$):** **1.546 ms** (cumprindo estritamente a meta RNF-08 de $< 2.000\text{ ms}$).
* **Benchmark Concorrente (50 Requisições, Concurrency=2):**
  * Taxa de Sucesso: **98,0% (49/50)**
  * Latência Média: **1.645,9 ms**
  * $p50$: **1.540,9 ms**
  * $p95$: **2.616,4 ms**
* **Política de Proteção de Fila (`MAX_GPU_QUEUE = 10`):**
  * Rejeição instantânea com `HTTP 429` e `Retry-After: 3` quando a fila atinge 10 requisições simultâneas, impedindo congelamento de VRAM ou descompasso do DirectML.

---

## 6. Considerações Éticas, Privacidade e Governança (Ethical & Privacy Considerations)

1. **Privacidade e Proteção de Dados (LGPD & Marco Civil):**
   * O pipeline inclui módulo de higienização de imagens que purga metadados EXIF sensíveis (coordenadas GPS de residências) e detecta/mascara informações pessoais (números de telefone, dados de contato e serigrafias não-técnicas) conforme a regra RB-15.
   * Rotação e expurgo programado de amostras de auditoria em `live_scans_history.jsonl`.

2. **Transparência e Explicabilidade:**
   * O sistema não fornece saídas em "caixa preta": cada predição é acompanhada de:
     * Nível de confiança percentual e semáforo visual (`green` $\ge 70\%$, `amber` $50\%-70\%$, `red` $< 50\%$).
     * Sinalizador de Out-of-Distribution (OOD) quando a foto diverge de padrões conhecidos.
     * Lista detalhada das Top-5 hipóteses com distâncias de cosseno e comprovação OCR correlacionada.

3. **Validação Cruzada de Plataforma (Guardrails Físicos):**
   * Previne alucinações de hardware: se uma placa-mãe AM4 é identificada com certeza pela serigrafia de soquete, o classificador de memória bloqueia predições impossíveis de DDR3 ou DDR5, forçando coerência eletromecânica.

---

## 7. Referências e Rastreabilidade

* Mitchell, M., et al. (2019). *Model Cards for Model Reporting*. FAT* '19: Proceedings of the Conference on Fairness, Accountability, and Transparency.
* Arquitetura Oficial do Projeto: [`steely-scraper/STEELY_VISION_ARCHITECTURE.md`](../STEELY_VISION_ARCHITECTURE.md)
* Roadmap e Critérios de Aceite: [`steely-scraper/docs/SPRINT_TASKS_ROADMAP.md`](SPRINT_TASKS_ROADMAP.md)
* Relatório Técnico de Métricas Sprint 15: `STEELY_SPRINT15_METRICS_REPORT.md`
* Relatório de Treino CPU e Cooler: `STEELY_CPU_COOLER_TRAINING_REPORT.md`
