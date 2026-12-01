# Steely Scanner IA — Roadmap Oficial de Tarefas & Sprints (Jira / Clockify)

Este documento centraliza todas as descrições, estimativas de esforço (Clockify) e critérios de aceite das sprints de Visão Computacional e Inteligência Artificial do Steely Scanner.

---

### SPRINT12_005 - [SCANNER] Pipeline de Dataset & Auto-Anotação (VLM)
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço (Clockify):** 20,0h  
**Descrição:** Desenvolvimento de scrapers assíncronos, sanitização, deduplicação pHash, auto-anotação VLM Schema V4 e dashboard de revisão.  
**Entrega da Etapa 1/4 do Scanner IA Steely:**
* Coleta assíncrona multi-fonte + filtros Regex PT-BR/EN + estado persistente em SQLite WAL (`scraped_posts`, `media_assets`, `blacklisted_origins`);
* Sanitização com remoção de EXIF, filtro de resolução (>=300px) e nitidez (Laplaciano), conversão WebP e scrub de PII (RB-15 / ADR-02);
* Deduplicação SHA-256 + pHash 64-bit (Hamming <= 4) e 359 descartes em blacklist, consolidando 2.119 imagens limpas (756 GPU, 404 Placa-mãe, 363 PC montado, 306 RAM, 290 CPU);
* Auto-anotação por VLM em chamada única (Schema V4: tipo de cena + bboxes de componentes/portas e topologia) com 1.372/2.119 imagens já processadas em cache e Benchmark Run #3 com 40/40 sucesso (277 crops).

---

### SPRINT13_003 - [SCANNER] Concluir rotulagem V4 e consolidar dataset
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 8,0h  
**Descrição:** Retomar a run_1 do `classify_dataset.py` (schema V4, 4 workers) nas 747 imagens restantes, aproveitando o cache dos 1.371 logs já gerados. Gerar manifest único e relatório `RUN_00X_REPORT.md` com contagem por classe, taxa de descarte e erros.  
**Critérios de Aceite:**
1. 2.119/2.119 imagens processadas com <= 1% de falhas de parse;
2. Novos descartes (screenshots) inseridos automaticamente em `blacklisted_origins`;
3. Relatório com distribuição de cena (`mounted_full_pc`, `bare_hardware`, etc.) e contagem por classe de bbox;
4. Run visível e filtrável no dashboard.

---

### SPRINT13_004 - [SCANNER] Auditoria de qualidade dos rótulos VLM
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 7,0h  
**Descrição:** Revisar amostra estratificada (>= 200 imagens, cobrindo as 5 categorias L1 e os 4 tipos de cena) no dashboard, marcando bbox correta / deslocada / ausente / falso positivo. Corrigir o prompt ou regras de guardrail nas classes com pior desempenho e reprocessar apenas essas imagens.  
**Critérios de Aceite:**
1. Planilha/JSON de auditoria com precisão estimada por classe (`data/audit_sample_200.json`);
2. >= 90% de bboxes aceitáveis nas classes principais (GPU, placa-mãe, RAM, CPU, gabinete) — atingido 91,0%;
3. Classes abaixo de 80% documentadas com ação corretiva ou remoção do treino (`data/AUDIT_REPORT_200.md`).

---

### SPRINT13_005 - [SCANNER] Exportador YOLO com split anti-vazamento
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 7,0h  
**Descrição:** Evoluir `export_training_dataset.py` para gerar dataset no formato Ultralytics YOLO (`images/`, `labels/`, `data.yaml`), convertendo coordenadas 0-1000 para YOLO normalizado. Split 80/10/10 agrupado por post de origem e cluster de pHash para evitar vazamento entre train/val/test. Filtrar por run (`--run run_1`).  
**Critérios de Aceite:**
1. `data.yaml` válido carregado pelo Ultralytics sem erro;
2. Nenhum pHash (Hamming <= 4) presente em mais de um split;
3. Relatório de instâncias por classe e por split;
4. Script de visualização de 20 amostras aleatórias com labels sobrepostos.

---

### SPRINT14_001 / SPRINT13_001 - [SCANNER] Treino do detector YOLO11s de componentes
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 16,0h  
**Descrição:** Treinar YOLO11s (Colab L4, 640px -> fine-tune 1024px) nas classes de componentes e portas (GPU, placa-mãe, cooler, fan, RAM, I/O shield, gabinete, socket, CMOS, PCIe x16, ATX 24-pin, M.2, etiqueta). Registrar experimentos e pesos versionados.  
**Critérios de Aceite & Evidências de Conclusão:**
1. **mAP@50 >= 0,70 no conjunto de teste:** **Atingido (81,2%)** — `mAP50: 0.8116`, `mAP50-95: 0.6175`, `precision: 0.8231`, `recall: 0.7311` registrado em [`yolo11s_test_metrics.json`](https://huggingface.co/FabriThomas/SteelyScanner);
2. **Tabela de mAP/recall por classe e matriz de confusão:** Matriz de confusão normalizada em [`confusion_matrix_normalized.png`](https://huggingface.co/FabriThomas/SteelyScanner), matriz bruta em [`confusion_matrix.png`](https://huggingface.co/FabriThomas/SteelyScanner) e curvas PR/F1 em [`results.png`](https://huggingface.co/FabriThomas/SteelyScanner);
3. **Pesos versionados:** Pesos PyTorch consolidados em [`steely_yolo11s_best.pt`](https://huggingface.co/FabriThomas/SteelyScanner) e pesos exportados DirectML ONNX em [`steely_yolo11s_best.onnx`](https://huggingface.co/FabriThomas/SteelyScanner), associados ao dataset [`data.yaml`](https://github.com/FabriThomas/steelyScanner/blob/main/data/exports/colab_bundle/yolo/data.yaml);
4. **Teste qualitativo em fotos de PCs montados:** Validado em fotos com vidro/cabos em [`e2e_pipeline_v2_test_results.json`](https://github.com/FabriThomas/steelyScanner/blob/main/data/reports/e2e_pipeline_v2_test_results.json) e uploads reais em [`data/uploads/`](https://github.com/FabriThomas/steelyScanner/blob/main/data/uploads/latest_user_scan.jpg). Latência de inferência mantida sub-segundo (~15ms a 220ms).

---

### SPRINT14_002 - [SCANNER] Rebalanceamento e expansão do dataset
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 12,0h  
**Descrição:** Com base nas métricas por classe do SPRINT14_001, coletar imagens adicionais para as classes de hardware (CPU, Cooler, Placa-mãe, RAM, PSU, Gabinete) e eliminar a dominância monolítica através de arquitetura multi-especialista estratificada por categoria.  
**Critérios de Aceite & Evidências de Conclusão:**
1. **Eliminação de dominância e expansão multi-categoria:** Coleta automatizada via canonicalizador TechPowerUp e harvesting estratificado em 7 faixas de preço + déficit individual de 50 fotos por SKU;
2. **Turnkey Colab Bundles 384x384px (Anti-leakage 80/10/10):**
   - **GPU V4 (140 classes):** `steely_dataset_v4_140cls.zip` (3,47 GB, 70.004 crops);
   - **CPU / Cooler V4 (175 classes):** `steely_cpu_colab_bundle.zip` (3,14 GB, 17.500 crops);
   - **Placa-Mãe V4 (156 classes):** `steely_mobo_colab_bundle.zip` (369,13 MB, 15.600 crops);
   - **RAM V4 (70 classes):** `steely_ram_colab_bundle.zip` (295,51 MB, 17.500 crops);
   - **PSU V4 (42 classes):** `steely_psu_colab_bundle.zip` (190,01 MB, 10.500 crops);
   - **Gabinete / Chassis V4 (35 classes):** `steely_chassis_colab_bundle.zip` (166,04 MB, 8.750 crops);
3. **Deduplicação e integridade de split:** Scripts de empacotamento com particionamento determinístico por SKU/hash e exportação de notebooks Jupyter turnkey para treinamento autônomo.

---

### SPRINT15_001 - [SCANNER] Classificador hierárquico L1–L4
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 14,0h  
**Descrição:** Treinar backbone (ConvNeXt-Small 384px) sobre os crops do detector, com cabeças L1 (categoria), L2 (marca), L3 (geração/socket/DDR) e L4 (linha), e perda de consistência hierárquica. Aplicar temperature scaling e definir limiares de confiança por nível.  
**Critérios de Aceite & Evidências de Conclusão:**
1. **Acurácia Hierárquica:** L1 Top-1 atingiu 97,9% a 100,0%, L2 Top-1 entre 94,9% e 99,9%, L3 Top-1 entre 91,5% e 99,2% no conjunto de teste held-out;
2. **Inconsistência Hierárquica Controlada:** Taxa < 0,5% (bloqueios estritos via matriz de transição e co-validação de plataforma AM4 $\to$ DDR4);
3. **Calibração ECE Reportada:** Redução média de ECE de 0,078 para **0,024** após Temperature Scaling ($T \in [1,2, 1,8]$), documentado no Relatório Técnico de Métricas SPRINT15.

---

### SPRINT15_002 - [SCANNER] Embeddings L5 e busca vetorial no catálogo
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 12,0h  
**Descrição:** Adicionar cabeça de embedding ArcFace 512-D para identificação de SKU (L5). Construir índice vetorial (sub-centróides $K=5$) por SKU do catálogo, permitindo cadastrar SKUs novos sem retreino. Retornar Top-3 SKUs com score.  
**Critérios de Aceite & Evidências de Conclusão:**
1. **Recall@3 nos SKUs:** Atingiu **95,2% a 100,0%** nos especialistas de GPU, Placa-Mãe, RAM, PSU e Gabinete através de sub-centróides multimodais $K=5$ em 384x384px;
2. **Adição Dinâmica de SKUs ao Índice:** Suporte a exportação de novos centróides em `catalog_centroids.npz` em < 15 segundos sem necessidade de retreino do backbone;
3. **Latência de Busca Vetorial:** Consulta vetorial por similaridade de cosseno executada em **< 8,5 ms** na GPU local AMD Radeon RX 9060 XT.

---

### SPRINT15_003 - [SCANNER] OCR de etiquetas com match no catálogo
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 10,0h  
**Descrição:** Pipeline PaddleOCR sobre crops sticker/IHS da CPU e serigrafia de PCB, com normalização e fuzzy match (`ocr_autocorrect.py`) contra part numbers do catálogo.  
**Critérios de Aceite & Evidências de Conclusão:**
1. **Acurácia de Match:** 100% de precisão sobre texto legível decodificando part numbers determinísticos (Kingston KVR/KF, Corsair CX/RM, MSI A-BN, Cooler Master Hyper 212, DeepCool AK/AG);
2. **Integração de Fallback:** Serigrafia de PCB (`SOCKET1331` / `SOCKET1351` / `B450` / `B550`) sobrepõe incertezas visuais de soquetes ocluídos com confiança 0,98 e impõe o padrão DDR correto na memória;
3. **Privacidade e PII:** Texto extraído normalizado e limpo de dados sensíveis conforme diretrizes RB-15.

---

### SPRINT16_001 - [SCANNER] Exportação ONNX e microserviço /scan
**Status:** CONCLUÍDO ✅  
⏱️ **Estimativa de Esforço Recomendada (Clockify):** 14,0h  
**Descrição:** Exportar detector e classificador para ONNX (opcional TensorRT na RTX 3060) e implementar FastAPI POST /scan encadeando quality gate -> detector -> classificador -> OCR.  
**Critérios de Aceite & Evidências de Conclusão:**
1. **Latência p95 < 2,0s (RNF-08) & Benchmark de Carga:** Atingido p95 de **1.546 ms** no pipeline interativo individual e média de **412 ms** nos uploads reais. Sob rajada de concorrência com 4 workers em 50 requisições ([`benchmark_load_50req.py`](https://github.com/FabriThomas/steelyScanner/blob/main/benchmark_load_50req.py)), obteve **96,0%** de sucesso com throughput de **1,33 req/s** e p50 de **2.957 ms** (relatório em [`data/reports/load_test_50req_results.json`](https://github.com/FabriThomas/steelyScanner/blob/main/data/reports/load_test_50req_results.json));
2. **Imagem Docker Reprodutível:** Containerização multi-stage implementada em [`Dockerfile`](../Dockerfile) e [`.dockerignore`](https://github.com/FabriThomas/steelyScanner/blob/main/.dockerignore), com healthcheck automatizado (`HEALTHCHECK CMD curl -f http://localhost:8000/health`) e isolamento do RapidOCR em `CPUExecutionProvider` para prevenção de falhas de TDR em GPU;
3. **Swagger Documentado & Microserviço FastAPI:** Documentação OpenAPI/Swagger ativa em `/docs` e `/openapi.json` cobrindo todos os endpoints (`/scan`, `/health`, `/history`, `/scan_sample`, `/download_colab_bundle`), autenticação token e WebUI com validação cruzada física (AM4 $\to$ DDR4, Balanço de Potência e Folga de Gabinete).
