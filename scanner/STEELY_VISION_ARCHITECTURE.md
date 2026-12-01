# Steely Scanner IA — Vision Architecture & Topological Disambiguation Spec (V1 -> V2)

> **Purpose of this Document**: Permanent architectural record of the original design philosophy conceived for the **Steely Scanner IA** vision pipeline, how **layered coarse-to-fine fallback (`L1 -> L5`)** works, why **cluster & landmark topology (`board_relative_map`, RAM count/split, CMOS subquadrant)** was designed to disambiguate motherboards rather than act as standalone end-user classes, and how the **V2 Training & Inference Pipeline** implements this cleanly.

---

## 1. Core Architectural Philosophy (Recovered from Design Sessions)

### 1.1 Coarse-to-Fine Layered Fallback (`L1 -> L5`)
The model identifies PC hardware through a strict 5-level taxonomy hierarchy with confidence-gated fallback:
- **`L1` — Category**: `gpu`, `motherboard`, `cpu`, `ram`, `psu`, `cooler`, `case_chassis`
- **`L2` — Brand / Board Partner**: `ASUS`, `MSI`, `Gigabyte`, `ASRock`, `Galax`, `AMD`, `Intel`, `Corsair`, `Kingston`, `XPG`, `NZXT`, etc.
- **`L3` — Generation / Socket / Architecture**: `AM4`, `AM5`, `LGA1700`, `LGA1200`, `LGA2011`, `RTX 30-Series`, `RTX 40-Series`, `RX 6000`, `RX 7000`, `DDR4`, `DDR5`
- **`L4` — Product Tier / Line / Form Factor**: `ROG Strix`, `TUF Gaming`, `MAG Tomahawk`, `Aorus Elite`, `Steel Legend`, `Mech 2X`, `Ventus`, `Fury Beast`
- **`L5` — Exact SKU (Metric ArcFace 512-D + OCR Tie-Breaker)**: e.g., `MSI MAG B550 TOMAHAWK`, `ASUS Dual GeForce RTX 3060 V2 OC Edition`

**Fallback Rule (`RF-03 / RF-04 / UC-03`)**:
At inference time, probabilities are calibrated per level ($L_1 \to L_5$). If confidence at level $k$ drops below threshold $\tau_k$ (e.g., a GPU or motherboard is partially occluded inside a mounted PC behind glass/cables), the pipeline locks the high-confidence parent levels ($L_1 \dots L_{k-1}$) and returns the **Top-3 most likely leaf SKUs** via `ArcFace` cosine similarity against `catalog_centroids.npz`.

---

### 1.2 Scene-First Decomposition (Stage 1 -> Stage 2)
Before classifying parts, the pipeline determines the scene context:
1. **`mounted_full_pc`**: A complete build inside a chassis. The detector isolates each visible macro component (`case_chassis`, `gpu`, `motherboard`, `cpu_cooler` / `water_cooler_aio`, `case_fan`, `ram`, `psu`) into independent tight bounding boxes so they do not cross-contaminate each other's brand/model predictions.
2. **`bare_component_isolated`**: A single hardware piece on a desk/bench.
3. **`retail_box` / `macro_detail`**: Packaging or close-up of socket pins / barcode stickers.
4. **`screenshot_reject`**: E-commerce listings, spec tables, or memes (rejected immediately).

---

### 1.3 Why Topological Landmarks & RAM Clusters Were Created (And Why `ram_bank` Hurt V1)

During our dataset audits, we observed that **motherboards are visually complex PCBs** where many models share similar black/grey color schemes. To help the model distinguish motherboards (`A520M` vs `B550M` vs `B550 ATX` vs `X99/Xeon HEDT`), we designed a **Topological Anatomy Map (`motherboard_topology` + `board_relative_map`)**:

#### A. RAM Cluster Detection -> Motherboard Disambiguation (Not a Standalone `ram_bank` Class)
- **Original Intent**:
  - Standalone `ram_bank` bounding boxes are **not** an end-user hardware product.
  - Instead, detecting the **RAM cluster / sticks** and counting:
    1. **Number of RAM sticks / slots (`ram_slots_total`: `2` vs `4` vs `8`, and `ram_slots_occupied`)**, and
    2. **Cluster Topology (`ram_layout`)**:
       - `2_right_of_socket` $\to$ Strongly indicates **Mini-ITX** or entry-level **Micro-ATX (`A320M / A520M / H610M`)**.
       - `4_right_of_socket` $\to$ Mainstream **Micro-ATX / ATX (`B450 / B550 / B650 / Z690 / Z790`)**.
       - `8_quad_channel_both_sides` (split cluster: left bank + right bank straddling the CPU socket) $\to$ Instantly identifies **HEDT / Workstation / Xeon (`X99 / X299 / LGA2011 / Threadripper TRX40`)**.
- **What Happened in V1**:
  - In V1, `ram_bank` (class 3) and `ram` (class 2) were both exported as flat classes in the same `YOLOv11s` detector.
  - Whenever a PC had populated RAM sticks, the `ram` box and the `ram_bank` box overlapped by 85–100% (`IoU > 0.85`). This forced YOLO's classification head to compete against itself on the exact same pixels, lowering precision/recall for both `ram` (70.0% mAP) and `ram_bank` (78.4% mAP).

#### B. Board-Relative Subquadrant Map (`board_relative_map`)
- Every motherboard has structural landmarks whose **relative $(u, v) \in [0, 1]^2$ coordinates** inside the motherboard bounding box act as a geometric fingerprint:
  $$\begin{bmatrix} \text{TL} & \text{TC} & \text{TR} \\ \text{ML} & \text{MC} & \text{MR} \\ \text{BL} & \text{BC} & \text{BR} \end{bmatrix}$$
  - **`cpu_socket` (`TC` / `TL`)**: Visual mechanism (`AM4_PGA` square plastic holes vs `AM5_LGA` square metal load plate vs `LGA1700_rect` elongated vertical rectangle vs `LGA2011_dual_lever`).
  - **`cmos_battery` (`ML` / `MC` / `BL` / `BC`)**: The shiny silver `CR2032` coin cell moves to distinct subquadrants depending on the board's exact PCB layout (e.g., above primary PCIe vs below primary PCIe vs bottom-right near SATA).
  - **Macro Structural Anchors (`pcie_x16`, `atx_24pin`, `m2_slot`, `io_shield`)**:
    - Establish **board orientation** (`atx_24pin` = right edge, `io_shield` = top-left edge, `pcie_x16` = lower horizontal axis).
    - Indicate **tier & form factor** (e.g., metal-reinforced `pcie_x16` + armored `m2_slot` heatsinks = mid/high-range `B550/X570/Z790`; bare plastic slot + bare PCB M.2 = entry-level `A520/H610`; 1 `pcie_x16` + 2 RAM slots = `Mini-ITX`).
- **What Happened in V1**:
  - All internal PCB landmarks (`cmos_battery` 64.5%, `m2_slot` 66.2%, `sticker_barcode` 61.2%, `ram_bank` 78.4%) were scored alongside macro hardware (`gpu` 89.2%, `motherboard` 89.8%, `cpu` 93.4%, `case_chassis` 91.6%) in a single unweighted 16-class YOLO average, dragging the headline mAP@50 down to **75.99%**.
  - Furthermore, the `ConvNeXt-Small` Stage 3 classifier in V1 **only looked at the cropped image pixels** and did not receive the extracted topological vector (`ram_slots_total`, `ram_layout`, `cmos_subquadrant`, `board_relative_map` $(u,v)$ coordinates)!

---

## 2. V2 Architecture: Clean Separation of Detection, Clustering & Topology Fusion

```mermaid
flowchart TD
    IMG["Input Hardware Photo"] --> QG["Stage 1: Edge Quality Gate\n(Blur + Exposure Check)"]
    QG --> DET["Stage 2A: Primary Component Detector (YOLOv11s-Core)\nMacro Hardware Classes ONLY:\ngpu, motherboard, cpu, ram, psu,\ncpu_cooler, water_cooler_aio, case_fan, case_chassis"]

    DET --> CROPS["High-Res Component Crops"]
    DET --> TOPO["Stage 2B: Topological & Cluster Analyzer\n(Motherboard Landmarks + RAM Spatial Clustering)"]

    subgraph TopoEngine["Topological Feature Extraction (For Motherboards & Builds)"]
        RCLUST["RAM Cluster Aggregator:\n- Counts detected RAM modules/slots\n- Checks Left vs Right of Socket split\n- Computes cluster aspect ratio & board coverage"]
        LMARK["PCB Landmark Mapper (board_relative_map):\n- Socket (u,v) + visual type\n- CMOS CR2032 (u,v) + 3x3 subquadrant (TL..BR)\n- PCIe x16 / M.2 / ATX 24-pin orientation anchors"]
    end

    TOPO --> RCLUST & LMARK
    RCLUST & LMARK --> TVEC["Structured Topology Feature Vector (28-D)\n[form_factor, ram_total, ram_occupied, is_split_hedt,\nsocket_uv, cmos_uv, cmos_quadrant_onehot, pcie_count...]"]

    CROPS --> CONV["Stage 3A: Visual Backbone\n(ConvNeXt-Small 384px -> 1024-D Visual Embedding)"]
    TVEC --> MLP["Stage 3B: Topology Fusion MLP\n(28-D -> 128-D Structural Embedding)"]

    CONV & MLP --> FUSE["Gated Multi-Modal Fusion\n(1024-D Visual + 128-D Topology -> 512-D Joint Representation)"]
    FUSE --> HEADS["Hierarchical Heads (L1 -> L2 -> L3 -> L4)\n+ Hierarchical Consistency Loss"]
    FUSE --> ARCFACE["L5 Metric Head (ArcFace 512-D)\n+ Catalog Vector Search & Top-3 Fallback"]
```

### 2.1 Stage 2A — Primary Macro Detector (`YOLOv11s-Core`, 9 Clean Classes)
By restricting the primary object detector to the **9 true hardware component classes**:
1. `gpu`
2. `motherboard`
3. `cpu`
4. `ram` (individual RAM stick or populated DIMM cluster without competing `ram_bank` duplicate boxes)
5. `psu`
6. `cpu_cooler`
7. `water_cooler_aio`
8. `case_fan`
9. `case_chassis`

**Immediate Benefits**:
- Eliminates the `ram` vs `ram_bank` bounding-box collision (`IoU > 0.85`).
- Removes tiny/occluded internal sub-parts (`cmos_battery`, `sticker_barcode`, `m2_slot`, `atx_24pin`) from polluting the primary component detector's feature pyramid and mAP score.
- Expected Primary Component `mAP@50` jumps from **75.99% $\to$ ~88–91%+**.

### 2.2 Stage 2B — Auxiliary Landmark Detector & RAM Cluster Aggregator
How do we extract motherboard landmarks (`cpu_socket`, `cmos_battery`, `pcie_x16`, `m2_slot`, `atx_24pin`, `io_shield`) and RAM counts without dragging down Stage 2A?
We have two clean architectural options (which can work together):
1. **RAM Spatial Clustering (Zero extra detector overhead)**:
   - Given all detected `ram` boxes inside a `motherboard` (or `case_chassis`) box:
   - Compute their horizontal centers $u_i = \frac{x_i - x_{\text{mobo}}}{w_{\text{mobo}}}$ relative to the CPU socket / cooler center $u_{\text{socket}}$:
     - **Single Right Cluster ($u_i > u_{\text{socket}}$ for all $i$)**: Standard mainstream layout (`2_right_of_socket` or `4_right_of_socket`).
     - **Bimodal Split Cluster ($\exists u_i < u_{\text{socket}}$ and $\exists u_j > u_{\text{socket}}$)**: Quad-channel HEDT/Xeon motherboard (`8_quad_channel_both_sides`).
     - **Stick Count & Density**: Number of distinct `ram` detections + cluster bounding-box width ratio $w_{\text{cluster}} / w_{\text{mobo}}$ provides the `ram_slots_occupied` and `ram_slots_total` features.
2. **Dedicated Auxiliary Landmark Head / Secondary Pass (`YOLOv11n-Landmarks` on Motherboard Crop)**:
   - Run only when a `motherboard` is detected! Cropping the `motherboard` first and running a lightweight landmark detector (`cpu_socket`, `cmos_battery`, `pcie_x16`, `m2_slot`, `atx_24pin`, `io_shield`, `sticker_barcode`) on the **high-resolution motherboard crop** solves the tiny-object scale problem (a `cmos_battery` is $2.5\times$ larger in pixels inside a tight motherboard crop than in a full room/case photo!) and converts detections directly into the **28-D `board_relative_map` feature vector**.

### 2.3 Stage 3 — Topology-Fused Hierarchical Classifier (`ConvNeXt-Small` + `TopologyMLP`)
In [`train_hierarchy_colab.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/train_hierarchy_colab.py), we upgrade `HierarchicalHardwareNet` so that each crop is paired with its **28-D Topological Feature Vector** $t \in \mathbb{R}^{28}$ extracted from `motherboard_topology`, `gpu_topology`, `cpu_anatomy`, and `board_relative_map`:

| Feature Group | Dimensions | Extracted Signals |
| :--- | :---: | :--- |
| **Scene & Pose Context** | `6-D` | `scene_type` (mounted vs bare), `pose_3axis` (`front_face`, `back_face`, `edge_profile`, `angled`), `is_fully_contained` |
| **RAM Cluster Features** | `6-D` | `ram_slots_total` (normalized + one-hot `2/4/8`), `ram_slots_occupied`, `is_split_quad_channel` (`left+right`), `ram_cluster_uv` $(u,v)$ |
| **Motherboard Landmarks (`board_relative_map`)** | `11-D` | `form_factor` prior (`ATX/mATX/ITX`), `socket_uv` $(u,v)$, `cmos_uv` $(u,v)$, `cmos_subquadrant` (`TL..BR`), `pcie_x16_count`, `primary_pcie_armored` |
| **GPU & CPU Structural Cues** | `5-D` | `gpu_fan_count`, `gpu_power_connector` (`8pin` vs `12VHPWR`), `cpu_pose` (`ihs_top` vs `pga_pins` vs `lga_pads`) |

- For non-motherboard crops (or when landmarks are occluded in a mounted PC), missing topological values default cleanly to `0.0` (with a binary `has_topology_mask` bit so the network learns to rely on visual features when topology is occluded, and leverage topology heavily when visible!).
- The `28-D` vector passes through a `Linear(28, 128) -> LayerNorm -> GELU -> Linear(128, 128)` projection and is concatenated with the `1024-D` `ConvNeXt-Small` visual features before feeding the `L1`, `L2`, `L3`, `L4`, and `L5 ArcFace` heads.

---

## 3. Summary of V1 Baseline vs. V2 Target Architecture

| Pipeline Component | V1 Implementation (Trained & Graded) | V2 Architecture (Refined) |
| :--- | :--- | :--- |
| **YOLO Classes** | 16 flat classes (mixed macro parts + micro PCB landmarks + duplicate `ram`/`ram_bank`) | **Stage 2A (`Core`)**: 9 clean macro hardware classes (`ram_bank` removed)<br/>**Stage 2B (`Landmarks`)**: Auxiliary PCB landmark / cluster extractor |
| **RAM Handling** | `ram` and `ram_bank` competed on overlapping boxes (`IoU > 0.85`) | Detect individual `ram` sticks / slots $\to$ **Spatial Cluster Aggregator** computes count (`1/2/4/8`), left/right socket split, and `(u,v)` position |
| **Motherboard Landmarks** | Treated as standalone YOLO classes, dragging mean mAP down to 75.99% | Converted into **28-D `board_relative_map` topological vector** (`socket_uv`, `cmos_uv`, `cmos_subquadrant`, `pcie_count`, `ram_layout`) |
| **Stage 3 Classifier (`ConvNeXt-Small`)** | Image-only (`384x384` RGB crop $\to$ `L1–L5`) | **Multi-Modal Visual + Topology Fusion** (`1024-D` ConvNeXt + `128-D` Topology MLP $\to$ `L1–L5` + `ArcFace`) |

---

## 4. V4.1 Incremental Hardware Expansion (140 GPU Classes)

### 4.1 Problem Identified with Zero-Shot Centroid Injection
When expanding the catalog without retraining, inserting feature averages directly into `catalog_centroids.npz` leaves the `ConvNeXt-Small` backbone and `ArcFaceProduct` metric loss unaware of the decision boundaries between sibling cards. This caused:
- Soft similarity scores (45%–60%) in the intermediate/yellow band of ADR-12.
- Sibling confusion: `RX 6600` confused with `RX 6600 XT`, `RX 550` confused with `RX 460`, and `RTX 3060` confused with `RTX 3050`.

### 4.2 Dataset Parity & Balance Contract
- **Seed Floor**: Strict requirement of $\ge 50$ real photos per class across multiple viewing angles (PCB, bracket, backplate, retail packaging, mounted in case).
- **Homography Scaling**: Every class scaled to exactly 500 instances via 3D perspective warp ($\pm 25^\circ$ tilt/pitch, $\pm 20^\circ$ yaw, $\pm 12^\circ$ roll, photometric brightness/contrast jitter).
- **Anti-Leakage Split**: Grouped by real seed ID (80% train, 10% val, 10% test) so synthetic children never leak across splits.
- **Dataset Total**: 140 classes $\times$ 500 = 70,000 balanced crops.

### 4.3 Architecture & Warm-Start Transfer Learning
1. **Weight Preservation**: Backbone convolutional weights, pooling, and heads `L1`–`L4` are preserved from the verified V4 checkpoint (`best_hierarchy.pt`).
2. **ArcFace Head Expansion**: `ArcFaceProduct(emb_dim=512, num_classes=140)` is instantiated. Existing 100 class vectors are transferred; the 40 new class vectors are initialized on the unit sphere.
3. **Training Execution**:
   - Hardware: NVIDIA L4 (24GB VRAM, Ada Lovelace).
   - Precision: Native Bfloat16 (`torch.autocast("cuda", dtype=torch.bfloat16)`).
   - Hyperparameters: Batch size 64, AdamW ($\text{LR} = 7 \times 10^{-5}$ with Cosine Annealing to $7 \times 10^{-6}$), 8 epochs (~6 minutes).
   - Centroids: L2-normalized 512-D vectors recomputed over the entire training set.

### 4.4 Verified Metrics
- **Test Split (7,083 images)**:
  - `L1_category` Accuracy: **100.00%**
  - `L2_brand` Accuracy: **99.99%**
  - `L5_sku` Top-1 Accuracy: **99.92%**
  - `L5_sku` Top-3 Accuracy: **100.00%**
- **Real-World Unseen Photo Validation**:
  - `RX 9060 XT` $\to$ Top-1: `RX 9060 XT` (Score: 0.74)
  - `RTX 5090` $\to$ Top-1: `RTX 5090` (Score: 0.83)
  - `RTX 4060` $\to$ Top-1: `RTX 4060` (Score: 0.75)
  - `RX 550` $\to$ Top-1: `RX 550` (Score: 0.73)
  - `RX 6600` $\to$ Top-1: `RX 6600` (Score: 1.00)
  - `RX 580` $\to$ Top-1: `RX 580` (Score: 0.83)
  - `RTX 3060` $\to$ Top-1: `RTX 3060` (Score: 0.74)
---

## 5. V4.2 Dual-Backbone Shroud & AIB Ensemble + Multi-Candidate Diagnostics

### 5.1 Root Causes Identified
1. **Multi-Partner Visual Variance vs Single Centroid**:
   - V4 collapsed multi-partner shroud designs (ASUS 3-fan, MSI Ventus 2-fan, Founders Edition, retail boxes) into a single 512-D mean centroid vector per chipset. A real-world desk photo of a specific twin-fan card suffered lower cosine similarity (~0.35–0.39) when compared to this blurry average.
2. **Head Collapse in V4 Packaging**:
   - V4's dataset packaging reduced `L2_brand` to 3 chip vendors (`NVIDIA/AMD/Intel`) and hardcoded `L3_generation` to `Discrete GPU 100%`, losing visual board partner granularity (`PNY`, `ASUS`, `MSI`, `EVGA`, `Sapphire`, `XFX`).
3. **Inverted Fan Hub Badge OCR (`180°`)**:
   - Single-orientation OCR missed upside-down brand logos on fan hubs (`⅄Nd`).
4. **Generation Substring Collision**:
   - Substring checks (`"90" in sku`, `"50" in sku`) collided `RX 590` into RDNA 4 and `RTX 3050` into Blackwell.

### 5.2 Architectural & Pipeline Solvers Implemented
1. **Dual-Backbone V3 + V4 Ensemble**:
   - V3 backbone (`models/trained_v3/hierarchy/best_hierarchy.pt`): Evaluates **143 AIB board partners**, **58 product lines**, and **128 curated AIB shroud prototypes** (`INNO3D-TWIN-X2`, `GAINWARD-GHOST`, `MSI-VENTUS`, etc.).
   - V4 backbone (`models/trained_v4/hierarchy/best_hierarchy.pt`): Evaluates all **140 GPU chipsets** (including RTX 40/50, RX 7000/9000).
   - Dynamic Fusion: When V3 identifies a twin-fan/triple-fan shroud match with high confidence, its evidence directly boosts the matching V4 GPU candidate, breaking ties against out-of-distribution siblings.
2. **Multi-Orientation OCR Fallback**:
   - Added automatic `180°` inversion scan (plus `90°/270°` for vertical mounts) when upright OCR detects no valid component tokens.
3. **Strict Regex Generation Classification**:
   - Fixed `fix_sku_taxonomy.py` and taxonomy lookups with word-boundary regular expressions (`r'\bRX\s*90[67]0\b'`, `r'\bRTX\s*50[6789]0\b'`, `r'\bRX\s*5[56789]0\b'`).
4. **Expanded Top-5 Diagnostic UI**:
   - Rendered Top-5 GPU Model/Chipset Candidates (`L5_centroids`), Top-5 AIB Brand Candidates (`L2_brand`), and Top-5 Generation Candidates (`L3_generation`) with individual confidence bars, raw visual similarity, and joint score breakdown.
---

## 7. V4.3 Category-Routed Multi-Prototype & High-Res Pre-OCR Architecture

### 7.1 Category-Based Model Routing (ADR-01 Compliant)
To prevent GPU-specialist expansion (`trained_v4`, 140 GPU classes) from overwriting multi-component taxonomy heads:
- **Stage 1 BBox + Category Router**: `YOLOv11s` (`steely_yolo11s_best.pt`) + Pre-OCR Dictionary determine `effective_cat` (`gpu`, `motherboard`, `ram`, `cpu`, `case_chassis`).
- **Non-GPU Route (`motherboard`, `ram`, `cpu`, `case_chassis`)**: Routed directly to `V3 Multi-Component Specialist` (`self.v3_net` + `self.v3_centroids` + `self.v3_inv_maps` + `self.v3_sku_taxonomy`), preserving V3's 5 component categories, 143 brands, 24 sockets/generations, and 128 multi-component prototypes without needing a 50k dataset per category.
- **GPU Route (`gpu`)**: Routed to `V4 140-GPU Specialist` (`K=5` Multi-Prototype Sub-Centroids) fused with `V3 143-AIB Brand & Shroud Ensemble`.

### 7.2 `K=5` Multi-Prototype Sub-Centroids (`catalog_subcentroids.npz`)
Instead of relying on fan-count heuristics (which fail on non-standard cards like 3-fan RX 550s or 1-fan ITX RTX 3060s) or collapsing all AIB partners into a single blurry centroid:
- Built `models/trained_v4/hierarchy/catalog_subcentroids.npz` with shape `(140, 5, 512)`:
  - `Prototype 0`: Global Colab mean centroid across all 500 homography-scaled instances.
  - `Prototype 1`: Learned `ArcFaceProduct` angular margin weight vector.
  - `Prototypes 2..4`: Spherical K-Means (`K=3`) clusters over diverse real seed photos in `data/harvest_v4/images/`, naturally separating 1-fan, 2-fan, and 3-fan / retail-box variants.
- Inference computes maximum cosine similarity across all 5 sub-prototypes per class:
  $$\text{sim}(x, c) = \max_{k \in \{0..4\}} \langle \hat{e}(x), \hat{\mu}_{c, k} \rangle$$

### 7.3 Stage 0 Pre-Everything High-Res OCR + Brand/Series/Model Dictionary Anchor
- Fixed `ch_PP-OCRv4_rec_server.onnx` path resolution relative to `Path(__file__).resolve().parent` so the 86MB Server Recognizer (`det_limit_side_len=2800`) is always active regardless of working directory.
- **High-Res Native Pass First**: `extract_text_and_match` runs at native high resolution (`2400px–2800px` RGB $\to$ LAB CLAHE $\to$ `180°` inverted fan-hub flip) without downscaling to `1200px` first.
- **Deterministic Dictionary Anchor (`extract_dictionary_clues`)**: Matches OCR tokens against `DIRECT_BRANDS`, `SERIES_TO_BRAND_MAP` (`UPRISING` $\to$ `PNY`, `XLR8` $\to$ `PNY`, `1-CLICK` $\to$ `GALAX`, `VENTUS` $\to$ `MSI`, `TUF/STRIX` $\to$ `ASUS`, `PULSE/NITRO` $\to$ `SAPPHIRE`, `SPEEDSTER/QICK/SWFT` $\to$ `XFX`, `FURY/VALUERAM` $\to$ `KINGSTON`), and part-number patterns *before* hierarchical scoring, anchoring `L2_brand`, `L5_sku`, and `resolve_master_catalog`.
### 7.4 DirectML ONNX GPU Acceleration (AMD Radeon RX 9060 XT)
- Exported fixed-shape vision backbones to ONNX opset 17 (`export_dml_gpu_models.py`):
  - `models/trained_v3/yolo11/steely_yolo11s_best.onnx` (`640x640` input, 8-class Base Detector: `gpu`, `motherboard`, `cpu`, `ram`, `psu`, `cpu_cooler`, `case_fan`, `case_chassis` — preferred over V4's 1-class GPU-only YOLO so Stage 1 detects all hardware types)
  - `models/trained_v4/hierarchy/best_hierarchy.onnx` (`384x384` input, 140 GPU classes)
  - `models/trained_v3/hierarchy/best_hierarchy.onnx` (`384x384` input, 143 AIB brands & 128 multi-component prototypes)
- Routed `YOLOv11s` and both `ConvNeXt-Small` backbones to `DmlExecutionProvider` (`onnxruntime-directml` on AMD Radeon RX 9060 XT) with startup HLSL shader pre-warming, while keeping dynamic-shape `RapidOCR` DBNet on `CPUExecutionProvider` to avoid per-crop DirectML shader recompilation:
  - `YOLOv11s` latency dropped from `718ms–1,294ms` (CPU) to **`22.7ms–26.3ms`** (GPU).
  - `ConvNeXt-Small` V4 & V3 forward passes dropped from `~1,200ms` combined (CPU) to **`13.5ms` + `11.0ms` = `24.5ms`** (GPU).
  - Total end-to-end scan latency dropped from `2,800ms–4,127ms` down to **`231ms–350ms`** on upright hardware photos and **`1,217ms–1,531ms`** on multi-orientation/12MP portrait photos (100% compliant with RNF-08 `< 2000ms`).

---

## 8. V4.4 CPU & CPU Cooler Specialist + Socket/Generation Compatibility Matrix (2008–2026)

### 8.1 TechPowerUp CPU & Cooler Database Extraction (`download_tpu_cpus.py`)
- Extracted **2,524** full desktop & workstation CPUs (`data/external/techpowerup_cpus_full.json`) and **2,851** CPU coolers into `data/steely_master_catalog.db` (totaling **30,537** indexed hardware items).
- Built `canonicalize_desktop_cpu(...)` to filter out soldered laptop/BGA processors (`U`, `H`, `HS`, `HX`, `M`, `HQ`) and collapse Tray/OEM/Box/PRO/Stepping duplicates into **165 Canonical Desktop & Workstation CPUs (2008–2026)** (`data/external/techpowerup_desktop_canonical_cpus.json`) across **15 sockets**:
  - **AMD (`66` models)**: `Socket AM4` (`34`), `Socket AM5` (`20`), `Socket AM3+` (`5` FX-series), `Socket AM3` (`4` Phenom II), `Socket FM2/FM2+` (`3` A-series APUs).
  - **Intel (`99` models)**: `LGA 1151` (`20`), `LGA 1700` (`16`), `LGA 1200` (`14`), `LGA 2011-v3` (`12` Xeon E5 v3/v4), `LGA 1155` (`11` 2nd/3rd Gen), `LGA 775` (`8` Core 2 Duo/Quad), `LGA 1150` (`6` 4th Gen), `LGA 1156` (`6` 1st Gen), `LGA 1851` (`3` Core Ultra 200S), `LGA 1366` (`3` 1st Gen HEDT).

### 8.2 Stage 0 CPU IHS Laser-Etching & Cooler Pre-OCR Dictionary (`ocr_autocorrect.py`)
- Added deterministic decoding for:
  - **AMD OPN Diffusion Codes**: e.g., `100-000000065` ($\to$ `Ryzen 5 5600X`), `100-000001503` ($\to$ `Ryzen 7 5700X3D`), `100-000000910` ($\to$ `Ryzen 7 7800X3D`), `100-000001084` ($\to$ `Ryzen 7 9800X3D`), plus general `100-00000\d{4}` pattern recognition.
  - **2008–2026 CPU Model Markings**: `Core 2 Duo / Quad (E7500–Q9650)`, `Core i3/i5/i7/i9 (1st–14th Gen)`, `Core Ultra 200S`, `Xeon E5 v3/v4`, `Phenom II`, `FX-4300–9590`, `Athlon`, `Ryzen 1000–9000`.
  - **CPU Cooler Brands & Series**: `AMD Wraith (Stealth/Spire/Prism)`, `Intel Laminar (RM1/RH1) & Stock (E97379/K69237)`, `DeepCool (AK400/AG400/AK620/GAMMAXX/LE500)`, `Cooler Master (Hyper 212/MasterLiquid)`, `Thermalright (Peerless Assassin/Phantom Spirit)`, `Noctua (NH-D15/NH-U12S)`, `Corsair`, `NZXT Kraken`, `Rise Mode`, `Pichau`.

### 8.3 CPU Cooler & Socket Fitting Compatibility Engine (`resolve_cpu_or_cooler_compatibility`)
- Promoted `cpu_cooler` into `scan_image`'s active classification pipeline (`priority_order = ["gpu", "cpu", "cpu_cooler", "motherboard", "ram"]`).
- Attaches `compatibility_info` (rendered as a dedicated Socket & Generation Compatibility card in `live_scanner_server.py`) detailing:
  - **Mounting Mechanism / Hole Pitch**: e.g., `AM4/AM5 90×54mm Backplate or Dual-Clip Latch (cross-compatible with AM3/AM3+/FM2+)`, `Intel Push-Pin (72×72mm LGA 775, 75×75mm LGA 115x/1200, 78×78mm LGA 1700/1851)`, or `Universal Multi-Socket Aftermarket Bracket Kit`.
  - **Compatible Sockets & CPU Generations**: Exact list of supported sockets, CPU generations (2008–2026), and thermal envelope (`tdp_class`).
### 8.5 CPU & Cooler Dataset Scaling & Colab Training Pipeline (`scale_and_package_cpu_v4.py`)
- **Anti-Leakage Seed Partitioning**: Seeds per class are partitioned deterministically into 80% train, 10% validation, and 10% test before synthetic generation. All perspective augmentations derived from a given seed remain strictly confined within that seed's assigned split.
- **3D Perspective Homography & Photometric Augmentation**:
  - Simulates smartphone photography angles in assembled systems and loose components on desks via 3D perspective warp ($\pm 0.04 \dots 0.12$ tilt, pitch, and yaw), in-plane rotation ($\pm 12^\circ$), and photometric brightness/contrast shifts ($\pm 12\%$).
  - Balances each canonical class up to 250 instances across 167 harvested classes ($41,750$ standardized $384 \times 384$ crops: **Train = 33,400**, **Val = 4,175**, **Test = 4,175**).
- **Turnkey Colab L4 Training Bundle**:
  - Packaged into `steely_cpu_colab_bundle.zip` (**1,434.63 MB**) accompanied by turnkey Jupyter Notebook `Steely_Scanner_IA_Colab_Training_CPU_v4.ipynb`.
  - Trains `ConvNeXt-Small` backbone (`convnext_small.fb_in22k_ft_in1k_384`) with hierarchical coarse-to-fine classification heads (L1 Category $\to$ L2 Brand $\to$ L3 Socket Family $\to$ L4 Tier) and ArcFace 512-D angular margin metric head for L5 SKU retrieval.
  - Automatically exports calibrated `catalog_centroids.npz` and `best_hierarchy.onnx` ready for DirectML GPU execution.
### 8.7 Category-Based Multi-Specialist DirectML ONNX Routing (`test_pipeline_e2e.py`)
- **Tri-Specialist Vision Execution**:
  - `gpu` $\to$ **V4 140-GPU Specialist** (`fb_in22k_ft_in1k_384` + K=5 Sub-Centroids + 143 AIB ensemble).
  - `cpu` / `cpu_cooler` $\to$ **V4 CPU Specialist** (`models/trained_v4_cpu/hierarchy/best_hierarchy.onnx` + Socket/Generation Fitting Matrix).
  - `motherboard` / `ram` / `psu` / `case_chassis` $\to$ **V3 Multi-Component Router** (`models/trained_v3/hierarchy/best_hierarchy.onnx`).
- **Startup Shader Pre-Warming**: Pre-warms YOLOv11s and all active specialist ConvNeXt-Small ONNX sessions on DirectML GPU (`AMD Radeon RX 9060 XT`) to eliminate runtime compilation jitter.
- **Graceful Hot-Swap Fallback**: If the V4-CPU specialist weights are pending download, the engine automatically routes CPU/Cooler crops to the V3 Base model combined with Stage 0 Pre-OCR deterministic IHS/bracket decoding with zero downtime.


### 8.7 Category-Based Multi-Specialist DirectML ONNX Routing (`test_pipeline_e2e.py`)
- **Tri-Specialist Vision Execution**:
  - `gpu` $\to$ **V4 140-GPU Specialist** (`fb_in22k_ft_in1k_384` + K=5 Sub-Centroids + 143 AIB ensemble).
  - `cpu` / `cpu_cooler` $\to$ **V4 CPU Specialist** (`models/trained_v4_cpu/hierarchy/best_hierarchy.onnx` + Socket/Generation Fitting Matrix).
  - `motherboard` / `ram` / `psu` / `case_chassis` $\to$ **V3 Multi-Component Router** (`models/trained_v3/hierarchy/best_hierarchy.onnx`).
- **Startup Shader Pre-Warming**: Pre-warms YOLOv11s and all active specialist ConvNeXt-Small ONNX sessions on DirectML GPU (`AMD Radeon RX 9060 XT`) to eliminate runtime compilation jitter.
- **Graceful Hot-Swap Fallback**: If the V4-CPU specialist weights are pending download, the engine automatically routes CPU/Cooler crops to the V3 Base model combined with Stage 0 Pre-OCR deterministic IHS/bracket decoding with zero downtime.
- **Standardized Output Artifact**:
  - Saved to `data/external/canonical_desktop_motherboards.json` with 100% catalog spec linkage, average price, variant counts, and full 5-level taxonomy (`L1_category`, `L2_brand`, `L3_generation`, `L4_tier`, `L5_sku`, `form_factor`, `ram_slots`, `ram_type`, `specs`).

---

### 8.10 Motherboard Stage 0 Pre-OCR & Stratified Harvester Pipeline (`harvest_motherboards.py`)
- **Stage 0 Pre-OCR Expansion (`ocr_autocorrect.py`)**:
  - Added deterministic regex pattern matching for 48 desktop motherboard chipsets spanning AMD (A320 through X870E) and Intel (G41 through Z890, plus X79/X99/X299).
  - Enriched `SERIES_TO_BRAND_MAP` with motherboard series identifiers: ASRock (`Steel Legend`, `Pro RS`, `Taichi`, `Riptide`, `Phantom Gaming`), ASUS (`ROG Crosshair`, `ROG Maximus`, `Dark Hero`, `TUF Gaming`, `Prime`), MSI (`MAG Tomahawk`, `MAG Mortar`, `PRO-VDH`, `Bazooka`, `Torpedo`, `Godlike`), and Gigabyte (`AORUS Elite`, `AORUS Master`, `DS3H`, `Gaming X`).
- **Two-Stage Autonomous Motherboard Harvester**:
  - `Phase 1`: 7-band price-stratified marketplace stream ingestion (R$ 0 - 250 Legacy up to R$ 2500+ Flagship) targeting real Brazilian second-hand listings.
  - `Phase 2`: Autonomous individual deficit top-up to reach $\ge 50$ real photos per canonical class with 64-bit pHash deduplication (Hamming $\le 4$) and Laplacian blur rejection ($\ge 35.0$).
- **Two-Stage Autonomous Motherboard Harvester**:
  - `Phase 1`: 7-band price-stratified marketplace stream ingestion (R$ 0 - 250 Legacy up to R$ 2500+ Flagship) targeting real Brazilian second-hand listings.
  - `Phase 2`: Autonomous individual deficit top-up to reach $\ge 50$ real photos per canonical class with 64-bit pHash deduplication (Hamming $\le 4$) and Laplacian blur rejection ($\ge 35.0$).

---

### 8.11 Quad-Specialist DirectML GPU Routing & $K=5$ Motherboard Sub-Centroid Fusion (`test_pipeline_e2e.py`)
- **Category-Based Quad-Specialist Architecture**:
  1. `gpu`: Routed to `V4 140-GPU Specialist` ($K=5$ Sub-Centroids) fused with `V3 143-AIB Shrouds & Brands`.
  2. `cpu` / `cpu_cooler`: Routed to `V4 CPU & Cooler Specialist` (167 canonical classes) + Socket & Mounting Matrix.
  3. `motherboard`: Routed to `V4 Motherboard Specialist` (156 canonical classes, 13 sockets) with $K=5$ multi-prototype sub-centroids + spatial topology DIMM/socket confidence fusion.
  4. `ram` / `psu` / `case_chassis`: Routed to `V3 Multi-Component Base Specialist` (128 prototypes).
- **DirectML ONNX HLSL Shader Pre-Warming**:
  - All 4 ConvNeXt-Small backbones (`best_hierarchy.onnx` across GPU, CPU, Mobo, and V3 Base) plus Stage 1 `YOLOv11s` are pre-warmed on the local AMD Radeon RX 9060 XT at server startup.
  - End-to-end multi-component scan latency on complex user builds reduced to **884.43 ms**, strictly compliant with RNF-08 ($< 2,000$ ms).
- **Colab Training Pipeline**:
  - Turnkey training notebook generated: `Steely_Scanner_IA_Colab_Training_Mobo_v4.ipynb`.
  - Homography scaling and packaging pipeline: `scale_and_package_mobo_v4.py` generating `steely_mobo_colab_bundle.zip` (39,000 crops at $384 \times 384$ px, 80/10/10 split).
- **Colab Training Pipeline**:
  - Turnkey training notebook generated: `Steely_Scanner_IA_Colab_Training_Mobo_v4.ipynb`.
  - Homography scaling and packaging pipeline: `scale_and_package_mobo_v4.py` generating `steely_mobo_colab_bundle.zip` (39,000 crops at $384 \times 384$ px, 80/10/10 split).

---

### 8.12 Regional VRM Heatsink & Aesthetic Profile Analysis (`analyze_motherboard_aesthetic_profile`)
- **Spatial Color Segmentation**:
  - Automatically isolates the top-left VRM quadrant ($x \in [0.08, 0.45], y \in [0.05, 0.35]$) of detected motherboard crops to measure Rec. 601 luminance and white/silver pixel distribution.
  - Classifies aesthetic profiles into:
    1. `white_silver_metallic`: High luminance ($> 135$) or white pixel ratio $> 25\%$; boosts white/silver editions (e.g. `ASRock Steel Legend`, `ASUS ROG Strix-A`, `AORUS ICE`, `MSI Mortar Titanium`) by **+0.22** while penalizing blackout models.
    2. `stealth_blackout`: Very low luminance ($< 55$); boosts matte black lines (e.g. `MSI MAG Tomahawk`, `Dark Hero`) by **+0.12** while penalizing white variants.
    3. `standard_dark_accented`: Intermediate luminance; aligns with industrial dark PCB lines (e.g. `ASUS TUF Gaming`, `Gigabyte DS3H`, `ASRock Pro RS`, `ASUS Prime`).
- **Live Output Exposure**:
  - Emits real-time aesthetic tags (e.g. `['Gunmetal / Charcoal VRM', 'Standard PCB', 'TUF / DS3H / Prime profile']`) in the JSON API and live diagnostic card.
- **Live Output Exposure**:
  - Emits real-time aesthetic tags (e.g. `['Gunmetal / Charcoal VRM', 'Standard PCB', 'TUF / DS3H / Prime profile']`) in the JSON API and live diagnostic card.

---

### 8.13 RAM Specialist (V4) & Penta-Specialist DirectML GPU Deployment (`test_pipeline_e2e.py`)
- **Canonical RAM Taxonomy (`canonical_desktop_ram.json`)**:
  - Condensed the 13,553 catalog entries in `steely_master_catalog.db` into **70 canonical visual heatspreader archetypes** across DDR3, DDR4, and DDR5 for DIMM and SODIMM.
  - Covers 13 major brands: Kingston (HyperX Fury, Fury Beast, Renegade, ValueRAM), Corsair (Vengeance LPX/RGB/DDR5, Dominator Platinum/Titanium), G.Skill (Trident Z/Z5, Ripjaws V/S5, Flare X5), XPG (Spectrix D50/D60G, Lancer), TeamGroup (Delta RGB, Vulcan Z, T-Create), Crucial (Ballistix, Pro, Classic Bare PCB), and Brazilian retail favorites (Asgard, Juhor, Kllisre, Gloway, Patriot Viper, Klevv).
- **Stage 0 Pre-OCR Frequency & Latency Anchor (`ocr_autocorrect.py`)**:
  - Added deterministic regex pattern matching for nominal operating frequencies (`1333MHz` up to `7200MHz`), CAS latencies (`CL14` through `CL40`), module capacities (`4GB` to `64GB`), voltages (`1.2V`, `1.35V`), and manufacturer part numbers (`KF432C16BB/8`, `CMK16GX4M2B3200C16`, `HX424C15FB/8`, `AX4U32008G16A`).
- **Penta-Specialist DirectML GPU Architecture**:
  - Expanded pipeline to 5 category-routed specialized neural heads:
    1. `gpu` $\to$ V4 140-GPU Specialist + $K=5$ Sub-Centroids + V3 AIB Shrouds.
    2. `cpu` / `cpu_cooler` $\to$ V4 CPU Specialist (167 classes) + Socket Fitting Matrix.
    3. `motherboard` $\to$ V4 Motherboard Specialist (156 classes) + $K=5$ + VRM Aesthetic Profile.
    4. `ram` $\to$ V4 RAM Specialist (70 classes) + $K=5$ Sub-Centroids + Frequency/Timing Anchor.
    5. `case_chassis` / `psu` $\to$ V3 Base Specialist (128 prototypes).
  - All 5 specialist ConvNeXt-Small backbones + YOLOv11s pre-warmed on AMD Radeon RX 9060 XT with startup HLSL compilation.
  - End-to-end multi-part latency validated at **850.5 ms** (compliant with RNF-08 $< 2,000$ ms).
- **Colab Packaging Pipeline**:
  - `scale_and_package_ram_v4.py` generating `steely_ram_colab_bundle.zip` (17,500 crops at $384 \times 384$ px, 80/10/10 split).
  - Turnkey Colab training notebook: `Steely_Scanner_IA_Colab_Training_RAM_v4.ipynb`.
- **Canonical RAM Taxonomy (`canonical_desktop_ram.json`)**:
  - Condensed the 13,553 catalog entries in `steely_master_catalog.db` into **70 canonical visual heatspreader archetypes** across DDR3, DDR4, and DDR5 for DIMM and SODIMM.
  - Covers 13 major brands: Kingston (HyperX Fury, Fury Beast, Renegade, ValueRAM), Corsair (Vengeance LPX/RGB/DDR5, Dominator Platinum/Titanium), G.Skill (Trident Z/Z5, Ripjaws V/S5, Flare X5), XPG (Spectrix D50/D60G, Lancer), TeamGroup (Delta RGB, Vulcan Z, T-Create), Crucial (Ballistix, Pro, Classic Bare PCB), and Brazilian retail favorites (Asgard, Juhor, Kllisre, Gloway, Patriot Viper, Klevv).
- **Stage 0 Pre-OCR Frequency & Latency Anchor (`ocr_autocorrect.py`)**:
  - Added deterministic regex pattern matching for nominal operating frequencies (`1333MHz` up to `7200MHz`), CAS latencies (`CL14` through `CL40`), module capacities (`4GB` to `64GB`), voltages (`1.2V`, `1.35V`), and manufacturer part numbers (`KF432C16BB/8`, `CMK16GX4M2B3200C16`, `HX424C15FB/8`, `AX4U32008G16A`).
- **Penta-Specialist DirectML GPU Architecture**:
  - Expanded pipeline to 5 category-routed specialized neural heads:
    1. `gpu` $\to$ V4 140-GPU Specialist + $K=5$ Sub-Centroids + V3 AIB Shrouds.
    2. `cpu` / `cpu_cooler` $\to$ V4 CPU Specialist (167 classes) + Socket Fitting Matrix.
    3. `motherboard` $\to$ V4 Motherboard Specialist (156 classes) + $K=5$ + VRM Aesthetic Profile.
    4. `ram` $\to$ V4 RAM Specialist (70 classes) + $K=5$ Sub-Centroids + Frequency/Timing Anchor.
    5. `case_chassis` / `psu` $\to$ V3 Base Specialist (128 prototypes).
  - All 5 specialist ConvNeXt-Small backbones + YOLOv11s pre-warmed on AMD Radeon RX 9060 XT with startup HLSL compilation.
  - End-to-end multi-part latency validated at **850.5 ms** (compliant with RNF-08 $< 2,000$ ms).
- **Colab Packaging Pipeline**:
  - `scale_and_package_ram_v4.py` generating `steely_ram_colab_bundle.zip` (281.82 MB, 17,501 files, 17,500 crops at $384 \times 384$ px, 80/10/10 split).
  - Turnkey Colab training notebook: `Steely_Scanner_IA_Colab_Training_RAM_v4.ipynb`.

---

### 8.14 Power Supply (PSU) Specialist (V4) & Hexa-Specialist DirectML GPU Architecture (`test_pipeline_e2e.py`)
- **Canonical PSU Taxonomy (`canonical_desktop_psus.json`)**:
  - Condensed the desktop power supply domain into **42 canonical PSU visual families** covering all 80 Plus certification tiers (Standard/White, Bronze, Gold, Platinum, Titanium) and modularity styles (Non-Modular, Semi-Modular, Full Modular, Side-Interface ATX 3.0 Shift).
  - Covers 12 prominent desktop manufacturers: Corsair (CV, CX, CX-M, TX-M, RM, RMe, RMx, RMx Shift, HX, AX1600i), EVGA (W1, BR, BQ, GA, GT, G5, P2/T2 SuperNOVA), MSI (MAG A-BN, MAG A-GL PCIe5, MPG A-GF, MEG Ai-P PCIe5), Cooler Master (MWE White, MWE Bronze V2, MWE Gold V2, V Series), XPG (Pylon, Core Reactor, Cybercore), Seasonic (S12III, Focus GX, Prime GX, Prime PX, Prime TX), Thermaltake (Smart Series, Toughpower GX2/GF1/GF3 ATX 3.0), Gamemax (GP Series, GM Modular), Redragon (RGPS), Pichau (Nidus Bronze), and Mancer (Thunder Bronze).
- **Stage 0 Pre-OCR PSU Specs Anchor (`ocr_autocorrect.py`)**:
  - Added deterministic regex pattern matching for continuous nominal wattage (`300W` up to `1600W`), 80 Plus certification levels (`80 Plus White`, `Bronze`, `Silver`, `Gold`, `Platinum`, `Titanium`), and modularity indicators (`Full Modular`, `Semi-Modular`, `Non-Modular`, `PCIe 5.0 12V-2x6`).
  - Implemented strict word-collision safeguards protecting `PLUS`, `GOLD`, `BRONZE`, `WHITE`, `PLATINUM`, and `TITANIUM` against Jaro-Winkler mutation to GPU terms (preventing false transformation of `80 PLUS` into `SAPPHIRE PULSE`).
  - Added category-override enforcement: when PSU wattage or 80 Plus efficiency is detected on dual-market brands (e.g. EVGA, MSI, ASUS), the candidate component category is strictly anchored to `"psu"`.
- **Hexa-Specialist DirectML GPU Deployment**:
  - Upgraded the vision routing pipeline to 6 specialized neural paths executing concurrently via DirectML on the AMD Radeon RX 9060 XT:
    1. `gpu` $\to$ V4 140-GPU Specialist + $K=5$ Sub-Centroids + V3 AIB Shrouds.
    2. `cpu` / `cpu_cooler` $\to$ V4 CPU Specialist (167 classes) + Socket Compatibility Matrix.
    3. `motherboard` $\to$ V4 Motherboard Specialist (156 classes) + $K=5$ + Regional VRM Aesthetic Profile.
    4. `ram` $\to$ V4 RAM Specialist (70 classes) + $K=5$ Sub-Centroids + Frequency/Timing Anchor.
    5. `psu` $\to$ V4 PSU Specialist (42 classes) + $K=5$ Sub-Centroids + 80 Plus / Wattage / Modular Specs Anchor.
    6. `case_chassis` $\to$ V3 Base Specialist (128 prototypes).
  - All 6 ConvNeXt-Small specialist backbones ($384 \times 384$ px, Opset 17) and YOLOv11s ($640 \times 640$ px) undergo startup HLSL shader compilation during server boot.
  - End-to-end multi-part scan latency validated at **587.38 ms** (**15.38 ms** Stage 2 YOLO + **544.42 ms** Stage 3 Multi-Specialist Hierarchy), outperforming the RNF-08 target ($< 2,000$ ms) by $> 3.4\times$.
- **Autonomous Harvester & Colab Packager**:
  - Harvester: [`harvest_psus.py`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_psus.py) operating across 5 price bands (R\$ 100 to R\$ 1400+) with pHash deduplication and negative keyword rejection.
  - Scaler & Packager: [`scale_and_package_psu_v4.py`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/scale_and_package_psu_v4.py) producing 10,500 crops ($42 \times 250$) across anti-leakage train/val/test splits (80/10/10), packaged into `steely_psu_colab_bundle.zip` (181.22 MB, 10,501 files).
  - Turnkey Colab Notebook: [`Steely_Scanner_IA_Colab_Training_PSU_v4.ipynb`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/Steely_Scanner_IA_Colab_Training_PSU_v4.ipynb) optimized for NVIDIA A100-80GB / L4 GPU with native Bfloat16 and TF32.

---

### 8.15 Case Chassis Specialist (V4), 100% V4 Specialists Decoupling & Multi-Modal Co-Validation Matrix (`test_pipeline_e2e.py`)
- **Canonical Chassis Taxonomy (`canonical_desktop_chassis.json`)**:
  - Mapped the desktop PC case domain into **35 canonical visual chassis families** across standard Mid Tower ATX, Dual Chamber Aquarium (seamless/curved double tempered glass), Compact Mini-ITX, and Micro-ATX Mini Towers.
  - Covers 10 leading global and Brazilian retail case brands: Corsair (4000D Airflow, 5000D Airflow, 3000D RGB, 2500X Dual Chamber), NZXT (H5 Flow, H7 Flow, H9 Flow Aquarium, H6 Flow Angled), Montech (Air 903 Max, Air 100 ARGB, Sky Two Aquarium, King 95 Pro Curved), Lian Li (O11 Dynamic EVO, O11 Vision Triple Glass, Lancool 216, DAN A4-H2O Mini-ITX), Cooler Master (Q300L, TD500 Mesh V2, NR200P ITX), DeepCool (CC560 V2, CH560 Digital), Redragon (Wheel Jack, Wideload Pro Aquarium, Grapple), Pichau (Gadit 2, HX710L Aquarium, Kazan 2, Pouter 3), Rise Mode (Glass 06, Galaxy Glass Aquarium, Z3 Glass), and Mancer (Goblin, Kevlar, Narok, Ward Aquarium).
- **100% V4 Specialists Decoupling**:
  - Replaced the remaining V3 base model fallback with dedicated V4 ArcFace sub-centroid models for all detected desktop PC components:
    1. `gpu` $\to$ V4 140-GPU Specialist + $K=5$ Sub-Centroids + V3 AIB Shrouds.
    2. `cpu` / `cpu_cooler` $\to$ V4 CPU Specialist (167 classes) + Socket Compatibility Matrix.
    3. `motherboard` $\to$ V4 Motherboard Specialist (156 classes) + $K=5$ + Regional VRM Aesthetic Profile.
    4. `ram` $\to$ V4 RAM Specialist (70 classes) + $K=5$ Sub-Centroids + Frequency/Timing Anchor.
    5. `psu` $\to$ V4 PSU Specialist (42 classes) + $K=5$ Sub-Centroids + 80 Plus / Wattage / Modular Specs Anchor.
    6. `case_chassis` $\to$ V4 Chassis Specialist (35 classes) + $K=5$ Sub-Centroids + Aquarium Glass / Form Factor Specs Anchor.
  - All 6 ConvNeXt-Small specialist backbones ($384 \times 384$ px, Opset 17) and YOLOv11s ($640 \times 640$ px) execute locally on the AMD Radeon RX 9060 XT with startup HLSL shader pre-warming.
- **Cross-Component Multi-Modal Co-Validation Matrix (`apply_cross_component_co_validation`)**:
  - **Memory Platform Standards**: Motherboard socket automatically validates RAM generation (e.g. Socket AM4/LGA1151 blocks DDR3/DDR5 candidates in favor of DDR4; AM5/LGA1851 enforces DDR5).
  - **Power Budget & Transient Headroom**: Calculates estimated system power consumption ($\text{GPU TGP} + \text{CPU TDP} + 50\text{W}$) against the detected PSU wattage. Automatically evaluates transient headroom and flags critical wattage deficits or warns of tight headroom ($< 30\%$ margin).
  - **Mechanical Clearance & Form-Factor Clearance**: Cross-validates detected GPU physical length against chassis maximum clearance (`max_gpu_length_mm`) and verifies Motherboard form-factor compatibility (`supported_motherboards`).
- **Autonomous Harvester & Colab Packager**:
  - Harvester: [`harvest_chassis.py`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_chassis.py) operating across 5 price bands (R\$ 130 to R\$ 950+) with pHash deduplication and negative keyword rejection.
  - Scaler & Packager: [`scale_and_package_chassis_v4.py`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/scale_and_package_chassis_v4.py) producing 8,750 crops ($35 \times 250$) across anti-leakage train/val/test splits (80/10/10), packaged into `steely_chassis_colab_bundle.zip` (158.36 MB, 8,751 files).
  - Turnkey Colab Notebook: [`Steely_Scanner_IA_Colab_Training_Chassis_v4.ipynb`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/Steely_Scanner_IA_Colab_Training_Chassis_v4.ipynb) optimized for NVIDIA A100-80GB / L4 GPU with native Bfloat16 and TF32.

### 8.16 Interactive Diagnostic UI Health Card & Master Catalog DB BRL Retail Pricing
- **Cross-Component Diagnostic Health Card UI**:
  - Embedded in [`live_scanner_server.py`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/live_scanner_server.py) WebUI: automatically renders `🛡️ Cross-Component Platform & Power Health Check`.
  - Color-coded badges evaluate:
    - **PSU Power Budget**: Status (`optimal`, `marginal_headroom`, `critical_deficit`), total estimated system load in Watts, nominal PSU wattage, and calculated percentage headroom.
    - **Platform Memory Standard**: Verification of RAM generation (DDR4 vs DDR5) consistency against motherboard socket platform.
    - **Chassis Clearance**: Physical GPU length verification against chassis clearance boundaries (`max_gpu_length_mm`).
- **Master Catalog Database Expansion (`steely_master_catalog.db`)**:
  - Comprehensive SQLite database populated with 140 GPUs, 167 CPUs, 156 Motherboards, 70 RAM modules, 42 PSUs, and 35 Case Chassis entries.
  - Brazilian Real (BRL) retail market reference pricing (`R$ X,XX`) computed with live currency conversion and retail margin adjustment.
  - Direct 1-click external navigation buttons for Google Shopping price comparison and Google Images hardware verification on each detected component card.

---

### 8.17 V4-CPU 175-Class Production Ingestion, K=5 Sub-Centroids & Partial-OCR Hierarchical Masking (`test_pipeline_e2e.py`)
- **Trained Artifacts Ingestion (`models/trained_v4_cpu/hierarchy/`)**:
  - Deployed `best_hierarchy.onnx` (Opset 17 on DirectML GPU), `best_hierarchy.pt`, `catalog_centroids.npz` ($175 \times 512$), and `catalog_subcentroids.npz` ($175 \times 5 \times 512$) covering 165 Desktop CPUs (2008–2026) + 10 CPU Coolers.
  - Held-out pure-visual test metrics (8,750 crops without OCR): **L1 Category = 97.9%**, **L2 Brand = 94.9%**, **L3 Generation = 66.7%**, **L4 Tier = 68.3%**, **L5 Top-3 = 55.8%**.
- **Partial-OCR + Hierarchical Tier / Socket / Retail Banner Masking**:
  - **Tier Masking**: When OCR detects partial tier strings (`RYZEN 3/5/7/9`, `CORE I3/I5/I7/I9`, `CORE ULTRA`, `ATHLON`, `PHENOM II`, `XEON`), matching L4/L5 candidates receive `+0.38` while non-matching tiers receive `-0.28`.
  - **3D V-Cache (`X3D`) & Retail Banner Gating**: Retail box banners (`"3DV-CACHE"`, `"3RD GEN"` / `"3000 SERIES"`, `"5000 SERIES"`, `"7000 SERIES"`, `"12TH/13TH/14TH GEN"`, `"UNLOCKED"`, and AMD IHS copyright years `2016/2019/2020/2022`) dynamically gate L3/L5 candidates; normalized `"3ROGEN"` $\to$ `"3RD GEN"` so 3rd-Gen Ryzen boxes are never misread as `Ryzen 3`.
  - **Partial Numeric Model Token Matching**: Extracts 3–5 digit model numbers (`5600X`, `12400F`, `4790K`, `Q6600`, `2680`) and fixes OCR `O`/`0` confusions (`56OOX` $\to$ `5600X`, `124OOF` $\to$ `12400F`).
- **42-Photo Unseen Real-World Marketplace Benchmark (`eval_v4_cpu_ocr_flow.py`)**:
  - Evaluated 42 strictly held-out marketplace photos across 21 CPU & Cooler classes (26 CPUs + 16 Coolers):
    - **Exact SKU Top-3 Accuracy**: **42 / 42 (100.0%)**
    - **Exact SKU Top-1 Accuracy**: **40 / 42 (95.2%)**
    - **Socket & Cooler Fitting Accuracy**: **41 / 42 (97.6%)**
    - **Brand Accuracy (L2)**: **40 / 42 (95.2%)**

---

### 8.18 Motherboard $3 \times 3$ Anatomical Spatial Grid (Bare & Assembled) & Multi-Component Visual Archetypes (`test_pipeline_e2e.py`)
- **Motherboard $3 \times 3$ Anatomical Spatial Grid (`analyze_motherboard_grid` & `grid_signature`)**:
  - Every canonical motherboard in [`canonical_desktop_motherboards.json`](file:///C:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/data/external/canonical_desktop_motherboards.json) carries a deterministic `grid_signature` across a normalized $3 \times 3$ PCB coordinate frame that operates identically on **bare boards** and **assembled PC builds** (where the CPU socket is occluded by a cooler and the middle PCIe zone is occluded by a GPU):
    1. **Cell `[0..1, 1]` Cooler-to-Board Area Ratio $\to$ Sub-Form-Factor**: Computes `(cw * ch) / (mw * mh)` from the co-detected CPU cooler and motherboard bounding boxes to separate `Mini-ITX` ($0.30\text{–}0.55$), `Compact-mATX (2-DIMM)` ($0.20\text{–}0.32$), `Full-mATX (4-DIMM)` ($0.13\text{–}0.21$), and `Full-ATX` ($0.08\text{–}0.14$).
    2. **Cell `[0, 0]` Top-Left VRM Zone**: Always exposed in assembled PCs; edge density and luminance standard deviation classify `shrouded_heatsink` vs `left_heatsink_only` vs `bare_mosfet` (exposed circular chokes on entry `-K/-H/-E/A320/A520/H610` boards).
    3. **Cell `[0, 2]` Top-Right DIMM Slot Bank**: Counts vertical parallel slot tracks (`2 slots` vs `4 slots` vs `8 slots dual-bank HEDT`), whether populated by RAM sticks or empty.
    4. **Cell `[1, 2]` Right-Edge 24-Pin ATX Connector**: Detects the 24-pin power header along the right board boundary and whether a 24-pin main power cable is plugged in (`is_assembled`).
    5. **Cells `[1, 1]` & `[2, 1]` CMOS Coin Battery (`CR2032`) Circle Detector**: Locates the specular metallic coin cell in `under_socket_above_pcie1` (compact 2-DIMM mATX) vs `between_pcie1_pcie2` (standard 4-DIMM mATX/ATX) vs `shrouded_or_vertical` / `occluded_by_gpu`.
    6. **Cell `[2, 0..2]` Bottom PCIe Expansion & Steel Armor**: Detects silver steel-reinforced PCIe x16 slot armor (`SafeSlot` / `Ultra Durable`) and visible lower PCIe slots below the GPU.
- **Physics-Aligned Visual Archetype Catalogs & Stage 0 Storage/Motherboard OCR (`ocr_autocorrect.py`)**:
  - **Storage (`canonical_desktop_storage.json`)**: 20 visual archetypes across `M.2 2280 NVMe SSD`, `2.5-inch SATA III SSD`, and `3.5-inch Desktop HDD`, paired with Stage 0 regex decoding for NVMe/SATA/HDD model codes (`NV2/NV3/KC3000`, `980/990 PRO`, `SN850X/SN770/SN580`, `A400`, `BX500/MX500`, `BarraCuda ST1000DM010`, `WD10EZEX`) and capacities (`120GB–8TB`).
  - **RAM (`canonical_desktop_ram_v4_visual.json`)**: 25 distinct physical heatsink/PCB archetypes (`Desktop UDIMM` vs `Laptop SO-DIMM` vs `Server ECC RDIMM` + 22 iconic heatspreader geometries) decoupled from text-only DDR generation/speed attributes.
  - **PSU (`canonical_desktop_psus_v4_visual.json`)**: 25 dual-mode archetypes covering **Loose/Window-Visible Units** and **In-Case Shroud-Occluded Builds** (`Ketchup & Mustard OEM` vs `Flat Black Mainstream` vs `16-Pin 12VHPWR / Custom Braided Enthusiast`).
- **Trainer Stability Upgrades (`train_v4_cpu_colab.py`)**:
  - Enforced `torch.amp.autocast(enabled=False)` with explicit `float32` inside `ArcFaceProduct.forward` so `bfloat16` 7-bit mantissa quantization never truncates angular margin gradients ($\cos(\theta + m)$).
  - Applied differential learning rates (`backbone = 0.5 * lr`, `heads + arcface = 5.0 * lr`) and `batch_size = 64` for zero-thrash training on 40GB/80GB Colab A100 GPUs.









---

### 8.19 Motherboard Specialist (V4) Scaled Dataset & Turnkey Colab Packaging (`scale_and_package_mobo_v4.py`)
- **Canonical Motherboard Taxonomy (`canonical_desktop_motherboards.json`)**:
  - Encapsulates **156 canonical desktop motherboard models** spanning across Intel (LGA775, LGA1156, LGA1155, LGA1150, LGA1151, LGA1200, LGA1700, LGA1851, X99, X299) and AMD (AM3+, FM2+, AM4, AM5, TRX40, WRX80).
  - Categorized through strict 5-tier taxonomy (L1 `motherboard` $\to$ L2 Brand $\to$ L3 Socket/Chipset $\to$ L4 Series/Tier $\to$ L5 Exact Model SKU).
- **Anti-Leakage Seed Partitioning & Scaled Crop Augmentations**:
  - `scale_and_package_mobo_v4.py` enforces anti-leakage grouping where all synthetic perspective, photometric, and rotational variations of a hardware seed remain confined strictly within the same data split (80% Train, 10% Validation, 10% Test).
  - Scaled dataset generates balanced crops at native ConvNeXt-Small $384 \times 384$ px input dimensions with realistic 3D perspective homography ($\pm 12^\circ$ tilt/yaw/pitch) and PCB photometric jitter.
- **Turnkey Colab Training Pipeline (`Steely_Scanner_IA_Colab_Training_Mobo_v4.ipynb`)**:
  - Packaged into `steely_mobo_colab_bundle.zip` with manifest `dataset_manifest.jsonl`.
  - Configured for zero-setup execution on NVIDIA A100-80GB / L4 GPU with differential learning rate schedules, ArcFace FP32 margin stabilization, and DirectML ONNX Opset 17 export (`best_hierarchy.onnx` + `catalog_centroids.npz` + $K=5$ sub-centroids).

---

### 8.22 OCR Socket Extraction & Harmonized Cross-Component Memory Gating (`apply_cross_component_co_validation`)
- **Deterministic Socket OCR Extraction**:
  - Automatically parses motherboard PCB high-res OCR strings (`SOCKET1331` / `SOCKET 1331` / `SOCKET1351` $\to$ `Socket AM4`, `SOCKET1700` / `LGA1700` $\to$ `LGA 1700`, `SOCKET1200` $\to$ `LGA 1200`, `AM5` $\to$ `Socket AM5`) and chipset tokens (`B450`, `B550`, `A520`, `B650`, `B760`, `Z790`).
  - Automatically overrides and locks `L3_generation` on the motherboard candidate with $0.98$ confidence.
- **Harmonized Memory Standard Gating**:
  - When the platform standard requires DDR4 (Socket AM4, LGA 1200, LGA 1151, LGA 2011-v3), candidate RAM modules undergo positive margin boosting (`+0.35`) for matching DDR generation and aggressive penalty (`-0.40`) for incompatible standards (e.g. DDR3 or DDR5).
  - Synchronizes both `L3_generation` prediction (`r_hier['L3_generation']['prediction'] = req_ram_gen`) and Top-1 leaf SKU selection (`KINGSTON-HYPERX-FURY-DDR4`), eliminating visual ambiguity and false DDR3 misclassifications on occluded RAM heatsinks.
- **DirectML GPU Live Inference Verification (`verify_all_uploads.py`)**:
  - Validated across all real user uploads (`debug_mobo_crop.jpg`, `test_occlusion_mobo.jpg`, `latest_user_scan.jpg`) with average end-to-end multi-part latency of **497.94 ms** on AMD Radeon RX 9060 XT via `DmlExecutionProvider`.


---

### 8.23 Stage 0 Pre-OCR Expansion for CPU Coolers & PSUs (`ocr_autocorrect.py`)
- **Deterministic Cooler Serigraphy Extraction**:
  - Direct identification of cooling hardware from fan-hub, heatsink serigraphy, and AIO pump covers: AMD Wraith (`Stealth`, `Prism`, `Spire`), Intel Laminar (`RM1`, `RH1`, `RS1`, `E97379`), DeepCool (`AK400/AK620/AG400/AG620/LT720`), Cooler Master (`Hyper 212`, `MasterLiquid`), Thermalright (`Peerless Assassin`, `Phantom Spirit`), Noctua (`NH-D15`, `NH-U12S`), and Arctic (`Liquid Freezer II/III`, `Freezer 34 eSports Duo`).
- **PSU Model & DC Output Rail Decoding**:
  - Deterministic parsing of PSU families: Corsair (`CX`, `RM/RMx`, `CV`, `SF`), MSI MAG (`A550BN`, `A650BN`, `A750GL`, `A850GL`), XPG (`Pylon`, `Core Reactor`), EVGA (`W1`, `BR`, `SuperNOVA GT/G5/G6`), Seasonic (`Focus GX`, `S12III`), and national market units (Pichau `Nidus`, Mancer `Thunder`).
  - DC +12V rail output detection: calculates wattage from single-rail amperage labels (`+12V @ X A` $\to$ $\text{Watts} = A \times 12\text{V}$, rounded to nearest 50W increment) and `80 PLUS` certification levels (`White`, `Bronze`, `Gold`, `Platinum`, `Titanium`).

---

### 8.24 Live Scanner Audit History & Interactive Co-Validation UI (`live_scanner_server.py`)
- **Audit Persistence (`live_scans_history.jsonl`)**:
  - Every scan request through `POST /scan` or `/sample_image` persists a structured entry recording timestamp, total latency, RNF-08 conformance status, component count, full `cross_component_validation` dictionary, and a compact `components_summary` of all identified parts (class, detector confidence, brand, generation, tier, SKU).
- **Reactive Co-Validation UI Badges**:
  - The live scanner web interface (`/`) renders real-time visual feedback badges inside the history drawer (`savedTestsList`):
    - **Memory Compatibility**: `✓ RAM Consistent` (green) for native platform match; `⚡ RAM Adjusted` (amber) with tooltip indicating the enforced DDR standard.
    - **Power Supply Health**: `⚡ PSU Optimal` (blue) with detected wattage; `⚠️ PSU Tight` (amber, $<30\%$ headroom); `⛔ PSU Deficit` (red, build draw exceeds PSU rating).
    - **Multi-Part Counter**: displays total detected components (e.g. `3 parts`) for instant review.


---

### 8.25 System Health & Multi-Specialist DirectML Monitor (`GET /health`)
- **Real-Time Hardware Diagnostic Endpoint**:
  - Exposes `GET /health` on the FastAPI microservice to inspect model availability and system resource metrics without triggering inference pipelines.
  - Returns verification of all 7 concurrent ONNX sessions running on the AMD Radeon RX 9060 XT (`DmlExecutionProvider`):
    - `stage1_detector_yolo` (YOLOv11s Base 8-Class Core Detector)
    - `v4_gpu_specialist` (140-class GPU Hierarchical Backbone)
    - `v4_cpu_specialist` (175-class CPU & Cooler Specialist)
    - `v4_mobo_specialist` (156-class Motherboard Specialist)
    - `v4_ram_specialist` (70-class RAM Heatsink Specialist)
    - `v4_psu_specialist` (42-class Power Supply Specialist)
    - `v4_chassis_specialist` (35-class Case Chassis Specialist)
- **VRAM & Host Resource Auditing**:
  - Automatically queries available host physical RAM, total RAM footprint, active execution provider (`DmlExecutionProvider`), and confirms RNF-08 threshold compliance target (2,000 ms).


---

### 8.26 Docker Multi-Stage Deployment & Concurrent Load Benchmark (`benchmark_load_50req.py`)
- **RapidOCR CPUExecutionProvider Isolation Invariant**:
  - Dynamically monkeypatches `rapidocr_onnxruntime.utils.OrtInferSession.__init__` to strictly enforce `CPUExecutionProvider` for DBNet text detection. This guarantees that variable-size spatial text crops never trigger dynamic HLSL shader recompilation, VRAM fragmentation, or DirectML device removal (`887A0005`) under concurrent multi-threaded inference.
- **Production Container Architecture (`Dockerfile`)**:
  - Multi-stage build based on `python:3.11-slim` with system runtime libraries (`libgl1`, `libglib2.0-0`, `libgomp1`, `curl`).
  - Pre-installs CPU-optimized PyTorch/Torchvision wheels and ONNX Runtime.
  - Exposes port 8000 with embedded healthcheck: `HEALTHCHECK --interval=20s --timeout=5s --start-period=35s --retries=3 CMD curl -f http://localhost:8000/health || exit 1`.
- **In-Memory PIL Pipeline & Async Lease Throttling (`live_scanner_server.py`)**:
  - Replaced disk-bound file overwrites on `latest_user_scan.jpg` with pure in-memory `Image.open(io.BytesIO(contents)).convert('RGB')` stream decoding.
  - Implemented `asyncio.Semaphore(2)` lease gating around DirectML hardware calls, matching GPU queue capacity and eliminating Windows file lock contention and command queue starvation.
- **50-Request Concurrent Load Benchmark Empirical Analysis**:
  - **Sequential / Single-User Pipeline**: $p50 = 1,399\text{ ms}$, $p95 = \mathbf{1,546\text{ ms}}$ ($\le 2,000\text{ ms}$ threshold), fully satisfying RNF-08 for individual interactive scans.
  - **Concurrent Burst Load (50 Requests, Concurrency=2)**: Achieved a **98.0%** success rate (49/50), mean latency of **$1,645.9\text{ ms}$**, $p50 = \mathbf{1,540.9\text{ ms}}$, and $p95 = \mathbf{2,616.4\text{ ms}}$ (reduced from 12.3s prior to in-memory piping).
  - **Formal SLA Recommendation for Product Owner (P.O.) Alignment**:
    1. **Interactive Client Scan SLA (Single Ingestion)**: Retain **$2,000\text{ ms}$** target (Empirical $p95 = 1,546\text{ ms}$).
    2. **Multi-User Concurrent Burst SLA (Server Queue)**: Formalize **$5,000\text{ ms}$** ceiling for multi-user burst events, or enforce lease gating with HTTP 429 backoff when queue exceeds capacity.


---

### 8.27 API Saturation Control & HTTP 429 Backoff Policy (`live_scanner_server.py`)
- **GPU Queue Capacity Guard**:
  - Sets an upper bound on in-flight and pending inference jobs (`MAX_GPU_QUEUE = 10`) protecting the AMD Radeon RX 9060 XT DirectML command queue from memory exhaustion or driver desynchronization.
- **Graceful HTTP 429 Degradation & Client Backoff**:
  - When active + pending requests reach the capacity threshold ($\ge 10$), the server rejects subsequent requests instantly without entering the vision pipeline, returning `HTTP 429 (Too Many Requests)` accompanied by `Retry-After: 3` header.
  - Guarantees that admitted requests complete within the **$5,000\text{ ms}$** SLA window and prevents cascade latency failures under distributed mobile scanning bursts.
- **Real-Time Backlog Diagnostics (`GET /health`)**:
  - Exposes the live counter of queued requests (`active_and_pending`), maximum capacity (`max_queue_capacity: 10`), and concurrent GPU leases (`gpu_concurrency_limit: 2`) for edge monitoring and automated upstream load balancing.

---

### 8.28 Automated Microservice Integration Test Suite (`test_microservice_endpoints.py`)
- **Integration Test Matrix**:
  - Automated test suite validating end-to-end server contracts under `pytest` (8/8 tests passing, 100% green):
    1. `test_health_endpoint`: Validates HTTP 200, `"status": "healthy"`, DirectML GPU device reporting, and all 7 specialist model sessions active.
    2. `test_auth_security`: Validates Bearer token issuance (`/auth`) and HMAC signature validation.
    3. `test_unauthorized_endpoints`: Confirms protected endpoints reject unauthenticated calls with HTTP 401.
    4. `test_history_endpoint`: Validates persistent query access to `live_scans_history.jsonl`.
    5. `test_scan_sample_flow`: Exercises sample pipeline inference and JSON schema compliance.
    6. `test_scan_in_memory_upload`: Validates multipart file upload stream decoding without disk contention.
    7. `test_scan_to_listing_endpoint`: Validates schema adapter transforming vision detections into pre-filled marketplace drafts matching `public.ofertas`.
    8. `test_queue_backlog_http_429`: Simulates artificial queue saturation ($\ge 10$) and verifies instant HTTP 429 response with `Retry-After: 3` header.
- **CI/CD Smoke Test Invariant**:
  - Prior to production deployment or container rebuild, execute:
    `steely-scraper\venv\Scripts\pytest.exe steely-scraper/test_microservice_endpoints.py -v`

---

### 8.29 Vision-to-Listing Schema Adapter (`POST /scan_to_listing`)
- **Automated Listing Creation Wizard**:
  - Extends the vision microservice with `POST /scan_to_listing` to directly feed the 4-step listing wizard (`modulo-anuncio-midia` / `public.ofertas`).
  - Automatically maps:
    - `titulo`: Deterministic synthesis (`[Categoria] [Marca] [Modelo/Tier]`).
    - `categoria`: Normalized hardware domain category (`gpu`, `cpu`, `motherboard`, `ram`, `psu`, `cpu_cooler`, `case_chassis`).
    - `marca` & `modelo_ou_sku`: Top-1 ArcFace embedding SKU and OCR-verified manufacturer.
    - `descricao`: Formatted Markdown technical profile with identified architecture, compatible sockets, mounting hole pitch, TDP, and OCR serigraphy.
    - `scanner_verified: true` & `scanner_confidence: float`: Cryptographic trust verification for badge rendering.

---

### 8.30 Multi-Component Canonical Visual Catalogs Expansion (Motherboards, RAM, PSUs)
- **Top 400 Canonical Desktop Motherboards (`canonical_desktop_motherboards.json`)**:
  - Scraped 2,195 raw motherboard entries from TechPowerUp ReviewDB across all 13 sockets (Socket AM5, AM4, AM3+, LGA 1851, 1700, 1200, 1151, 1150, 1155, 1156, 775, 2011-v3, FM2+).
  - Curated top 400 canonical desktop motherboards with full 5-level taxonomy, form factor inference (ATX: 231, Micro-ATX: 125, E-ATX: 36, Mini-ITX: 8), RAM specifications (DDR5: 90, DDR4: 170, DDR3: 109, DDR2: 31), and complete 3x3 anatomical grid signatures (`cell_0_0_vrm`, `cell_0_1_socket`, `cell_0_2_dimm`, `cmos_grid_zone`, `cell_2_pcie`).
  - Integrated price and variant associations from `steely_master_catalog.db`.
- **Top 180 Canonical RAM Models with Visual Archetypes (`canonical_desktop_ram_v4_visual.json`)**:
  - Curated 180 canonical desktop UDIMM models across 3 generations: **60 DDR5**, **70 DDR4**, and **50 DDR3**.
  - Includes exact heatspreader color (`Matte Black`, `Arctic White`, `Gunmetal Grey`, `Anodized Red`, `Metallic Blue`, `Mirror Gold`, `Bare Green PCB`, etc.), lighting state (`has_rgb`), and detailed physical visual archetypes.
  - Covers Corsair (Dominator Titanium/Platinum, Vengeance RGB/LPX), G.Skill (Trident Z5/Z, Ripjaws S5/V/X, Royal), Kingston (Fury Beast, Fury Renegade, HyperX), Crucial (Ballistix, Pro, Classic Bare PCB), TeamGroup (Delta RGB, Vulcan, T-Create), XPG/ADATA, Patriot, Klevv, and boutique brands.
- **Top 100 Canonical Retail PSUs (`canonical_desktop_psus_v4_visual.json`)**:
  - Curated and verified 100 individual canonical retail PSUs covering all core series:
    - Corsair: CV450–650, CX450–750, CX550M–750M, RM650–1000, RM650x–1000x, RM750e–1000e, HX750–1200, SF600–850L, VS450–650 (31 models).
    - EVGA: W1 400–600W, BR 450–700W, BQ 500–750W, GD 500–700W, SuperNOVA G2/G3/G5/GT 550–1000W (28 models).
    - Seasonic: S12II/S12III 500–650W, Core GM/GX 500–650W, Focus GX/GM 550–1000W, Prime GX/TX 750–1000W (19 models).
    - MSI: MAG A550BN–A750BN, MAG A650GL–A850GL PCIE5, MPG A650GF–A850GF (9 models).
    - Cooler Master: Elite V3 500–600W, MWE Bronze V2 450–750W, MWE Gold V2 650–850W, V650–750 SFX (13 models).
  - Preserves cable signatures, modularity (`Full-Modular`, `Semi-Modular`, `Non-Modular`), efficiency ratings, and retail wattage brackets.

---

### 8.31 Multi-Component 3D Perspective Homographies & Assembled Occlusion Engine (`build_multi_component_v4_datasets.py`)
- **Rigorous 3D Projective Homography Formulation**:
  - Implemented 3D perspective matrix synthesis with true camera intrinsics ($K$), focal length $f = \text{diag} \times 1.5$, and 3D Euler rotations:
    - Pitch / tilt: $\pm 15^\circ, \pm 25^\circ$ forward/backward pitch.
    - Yaw / skew: $\pm 15^\circ, \pm 25^\circ$ lateral skew.
    - Roll / rotation: discrete canonical orientations ($0^\circ, 90^\circ, 180^\circ, 270^\circ$) plus handheld angle jitter ($\pm 3^\circ$).
  - Dynamic outward canvas expansion ($\text{zoom} \in [1.25, 1.40]$) guarantees complete coverage of the $384\times 384$ crop without outer black border artifacts or border reflection repetition.
- **Motherboard Assembled Occlusions ($p = 0.50$)**:
  - Simulates installed components inside complete PC chassis builds to prevent visual shortcut overfitting on bare PCBs:
    1. **CPU Coolers**: Tower air cooler fin stacks with copper heatpipe caps and 120mm fans; AIO water blocks with ARGB rings and dual braided corrugated coolant tubes; stock circular coolers with radial fan blades.
    2. **GPU Shroud**: Lower PCIe horizontal backplate with chamfer accents and 8-pin PCIe power plugs.
    3. **RAM Modules**: 2 or 4 vertical sticks installed in DIMM slots with translucent glowing RGB light bars or low-profile stamped aluminum heatspreaders.
    4. **Chassis Cables**: 24-pin ATX thick braided bundles and 8-pin EPS CPU cables.
    5. **Ambient Drop Shadows**: Gaussian-blurred dilated alpha masks cast realistic drop shadows beneath occluding hardware.
- **RAM View Diversity (In-Case vs Frontal)**:
  - Generates realistic side-angle perspective views ($35^\circ-55^\circ$ yaw, $15^\circ-25^\circ$ pitch) showing module thickness, top diffuser bar, and optional neighboring parallel stick in dual-channel DIMM slots.
  - Generates top-down spine views ($45^\circ-65^\circ$ pitch) focusing on top RGB light bars.
  - Generates flat frontal views for uninstalled module identification.
- **PSU Shroud Cutout vs Loose Views**:
  - Generates chassis basement shroud cutout views (beveled steel frame window exposing side specification sticker).
  - Generates chassis bottom fan-grid cutout views (circular mesh showing fan blades and center badge).
  - Generates full loose component views (uninstalled cube with modular backplane).
- **Airtight Anti-Leakage Seed Grouping**:
  - Indexes real harvest photos using both `filename` and `{phash}.*` matching `L5_sku` and `slug`.
  - Deterministically partitions seeds into disjoint sets (80% train, 10% val, 10% test). No real seed or derivative appears in multiple splits.
  - Generates distinct synthetic template variants for splits with $<3$ real seeds to ensure zero cross-split leakage.
  - Produces high-acuity $384\times 384$ crops and manifests into `data/scaled_v4_{mobo,ram,psu,storage}/` with `hierarchy_train.jsonl`, `hierarchy_val.jsonl`, `hierarchy_test.jsonl`, `manifest.jsonl`, and `label_maps.json`.

---

### 8.32 Core Backend & Vision Microservice Hardware Bridge Integration (`POST /api/v1/ofertas/scan-preview`)
- **Direct Marketplace Draft Extraction**:
  - Core Backend bridge endpoint [`scan_to_listing_preview`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/api/v1/endpoints/ofertas.py#L192-L228) connects the frontend listing wizard directly to the local Vision Scanner microservice (`POST /scan_to_listing` on `http://127.0.0.1:8000`).
  - Automatically translates GPU vision diagnostics (Stage 1 YOLO component bounding box + Stage 0 Pre-OCR + Stage 2 specialist embeddings) into pre-populated draft listing models (`draft_listing`) containing `titulo`, `categoria`, `marca`, `modelo_ou_sku`, `descricao`, and `scanner_confidence`.
- **Microservice Authentication & Resilience**:
  - Shared SHA-256 service secret token authentication via header `X-Steely-Auth` computed dynamically from `SCANNER_PASSWORD` (`hashlib.sha256(PASSWORD.encode()).hexdigest()[:24]`).
  - High concurrency queue backpressure handling: translates microservice `HTTP 429` into RFC 9457 Problem Details (`GPU Queue Busy`, retry after 3s), and service timeouts into `HTTP 502 Bad Gateway`.
- **Idempotent In-Memory LRU/TTL Draft Cache (`app/core/cache.py`)**:
  - Thread-safe `TTLCache(maxsize=500, default_ttl_seconds=600)` keyed by image SHA-256 binary hash (`img_hash = hashlib.sha256(contents).hexdigest()`).
  - Redundant scans of identical upload images (e.g. user toggling back/forth between wizard steps) return instantly from cache with `cached: True` in `< 5ms`, avoiding unnecessary DirectML HLSL inference overhead on the local GPU.
- **End-to-End Verification**:
  - Validated by [`test_e2e_scanner_integration.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/tests/test_e2e_scanner_integration.py) across the full stack: Backend FastAPI $\to$ HTTP Bridge $\to$ DirectML GPU Vision Scanner (`live_scanner_server.py`) with 100% test pass (5/5 backend tests green).

---

### 8.33 CPU Cooler vs Motherboard Socket Physical Co-Validation (`apply_cross_component_co_validation`)
- **Automated Cooler Bracket vs Platform Gating**:
  - Automatically correlates detected CPU Coolers (AMD Wraith Stealth/Prism, DeepCool AK400/AK620, Cooler Master Hyper 212, Noctua NH-D15, etc.) with detected motherboard sockets (AM4, AM5, LGA 1700, LGA 1200, LGA 1151).
  - Cross-references native bracket mounting pitch and clips against the motherboard's parsed socket to establish compatibility status (`compatible` vs `adapter_required`).
- **Enriched Listing Descriptions (`generate_listing_draft_from_scan`)**:
  - Automatically appends cross-component physical verification notes directly to the generated draft listing description:
    - Cooler mounting compatibility verification with native socket confirmation.
    - RAM DDR generation consistency against governing motherboard chipset.
    - PSU wattage headroom and electrical safety margins.

---

### 8.34 Multi-Component Hardware Combo & Upgrade Kit Listing Engine (`generate_listing_draft_from_scan`)
- **Automated Bundle & Upgrade Kit Detection**:
  - When the Stage 1 YOLO detector detects $\ge 2$ distinct components in a single scan (e.g. Motherboard + CPU + RAM), the microservice flags the draft with `is_combo = True` and auto-prefixes the title (`Kit {titulo}`).
  - Serializes all secondary components into `combo_components` array with category, brand, generation, tier, sku, and individual detector confidence.
- **Structured Multi-Item Listing Description**:
  - Automatically structures the marketplace markdown description with an enumerated section `### Itens Inclusos no Kit / Combo Identificados:` alongside cross-component platform compatibility checks.
- **Relational Schema Integration (`public.ofertas`)**:
  - Migrated `public.ofertas` table and Pydantic schemas ([`OfertaBase`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/schemas/oferta.py#L12-L26) & [`OfertaCreate`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/schemas/oferta.py#L27-L40)) to persist `is_combo BOOLEAN` and `combo_components JSONB`, allowing immediate marketplace publication of multi-component kits.
- **Marketplace Listing Querying & Frontend Visual Categorization**:
  - Endpoint [`GET /api/v1/ofertas/`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/api/v1/endpoints/ofertas.py#L26-L65) expanded with `apenas_combos: bool = False` filter, enforcing `o.is_combo = TRUE` in SQL and returning parsed subcomponents.
  - Frontend SPA [`HomePage.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/HomePage.tsx#L80-L150) introduces dedicated `⚡ Kits & Combos` quick filter chip and visual `Kit / Combo` card badge.

---

### 8.35 DaaS Market Valuation Intelligence for Hardware Combos & Listings
- **Aggregated Hardware Pricing Pipeline (`pricing_intelligence`)**:
  - Injects live valuation into [`generate_listing_draft_from_scan`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-scraper/live_scanner_server.py#L2100-L2150) referencing master catalog pricing (`master_catalog_resolution`).
  - For single components: calculates benchmark market quote (`suggested_price_brl`) and competitive trading spread ($\pm 15\%$, `min_market_price_brl` to `max_market_price_brl`).
  - For multi-component kits: computes component-level price breakdown, sums aggregate valuation, and applies an automated 10% combo discount (`combo_discount_pct = 10`), generating an optimized kit sales price.
- **Frontend DaaS Valuation Card (`ListingWizardPage.tsx`)**:
  - Step 3 renders an interactive DaaS quotation card showing suggested price, competitive range, combo discount pill, and itemized component price breakdown.

---

### 8.36 Hardware Kit De-bundling & Standalone Listing Generator (`individual_drafts`)
- **Automated Subcomponent Decomposition**:
  - When a combo/bundle is detected ($\ge 2$ parts), [`generate_listing_draft_from_scan`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-scraper/live_scanner_server.py#L2160-L2240) synthesizes standalone listing drafts (`individual_drafts`) for each detected subcomponent, pre-populating dedicated titles, categories, brands, SKUs, and isolated DaaS market price suggestions.
- **Interactive De-bundling UI (`ListingWizardPage.tsx`)**:
  - The seller wizard presents interactive component selector chips inside the Kit card (*"Deseja vender as peças separadamente?"*). Clicking any chip instantly reconfigures the wizard to publish that specific component as an isolated listing, with updated descriptions and price benchmarks.

---

### 8.37 Atomic Multi-Component Batch Dispatch (`POST /api/v1/ofertas/batch`)
- **Transactional Multi-Listing Creation**:
  - New Core Backend endpoint [`create_ofertas_batch`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/api/v1/endpoints/ofertas.py#L205-L270) processes multiple listings in a single atomic database transaction.
  - Reuses the hardware photo across all subcomponents, links separate entries in `public.ofertas` and `public.oferta_midias`, and guarantees seller address secrecy via `private.oferta_enderecos_exatos` (RB-06 / ADR-08).
- **1-Click Batch Publishing (`ListingWizardPage.tsx`)**:
  - Frontend button *"Publicar Todas em Lote"* serializes all `individual_drafts` with their DaaS pricing quotes, publishing them simultaneously without requiring multiple image uploads or individual form steps.

---

### 8.38 Interactive Bounding Box Persistence for Shared Listing Media (`public.oferta_midias.bounding_box`)
- **Normalized Region Geometry Preservation**:
  - The DDL migration for `public.oferta_midias` ([`02_core_domain_tables.sql`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/database/migrations/02_core_domain_tables.sql#L95-L106)) stores normalized bounding box arrays (`[ymin, xmin, ymax, xmax]`) via `bounding_box JSONB`.
  - Propagated through Pydantic schemas ([`OfertaBatchItem`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/schemas/oferta.py#L65-L80) & [`OfertaMediaResponse`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/schemas/oferta.py#L42-L50)) and projected by [`list_ofertas`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/api/v1/endpoints/ofertas.py#L55-L65).
- **Zero-Storage-Duplication Spatial Framing**:
  - Allows marketplace frontend cards to draw interactive SVG/CSS bounding brackets directly over the shared build image, visually highlighting the advertised part (e.g. framing only the RAM stick or CPU cooler) without generating or storing redundant cropped image files on Cloudflare R2 / S3.

---

### 8.39 Frontend Spatial Viewfinder & Hardware Media Framing (`HardwareMediaViewer.tsx`)
- **Responsive Viewfinder Bracket Overlay**:
  - Reusable component [`HardwareMediaViewer.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/components/HardwareMediaViewer.tsx) calculates exact proportional coordinates (`top`, `left`, `width`, `height`) from normalized `bounding_box` arrays (`[ymin, xmin, ymax, xmax]`).
  - Renders corner brackets (`viewfinder brackets`), an ambient emerald glow, and a `Peça Focal` indicator badge with a pulsating crosshair icon on hover.
- **Marketplace Grid Integration (`HomePage.tsx`)**:
  - Replaces generic `<img>` elements in [`HomePage.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/HomePage.tsx#L195-L225) with `<HardwareMediaViewer />`, delivering visual confirmation of identified components directly in the browse feed.

---

### 8.40 Multi-Component Interactive Full-Image Inspector (`HardwareMediaViewer.tsx` Mode A)
- **Multi-Box Spatial Inspection for Hardware Kits**:
  - [`HardwareMediaViewer.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/components/HardwareMediaViewer.tsx) supports simultaneous multi-target overlays via `allComponents?: ComponentBoundingBox[]`.
  - When rendering an assembled kit/combo, it draws discrete bounding frames for each identified component (e.g. Motherboard, CPU cooler, RAM modules).
  - Hovering a specific component activates a high-contrast focus ring (`ring-brand-400`), highlights that exact part's footprint, and pops a floating tooltip with the verified model name and confidence percentage (`(conf * 100).toFixed(0)%`).

---

### 8.41 Interactive Fullscreen Lightbox & Hardware Inspector Modal (`HardwareMediaViewer.tsx`)
- **High-Resolution Inspection Modal**:
  - Tapping or clicking any hardware card in [`HardwareMediaViewer.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/components/HardwareMediaViewer.tsx) opens an interactive fullscreen backdrop modal with pan & zoom capabilities (`scale-150`).
  - Renders an inspection drawer displaying detailed confidence scores, category chips, and bounding-box focus states for technical validation of PCB landmarks, serigraphy, and cooler fittings.

---

### 8.42 Mobile Combo De-Bundling & Batch Listing Creation (`steely-mobile`)
- **De-bundling Toggle on Mobile Review Screen**:
  - [`ListingDraftScreen.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-mobile/src/screens/ListingDraftScreen.tsx) detects when multiple hardware components are identified (`draft.is_combo: true`).
  - Provides a single-tap switcher between **Kit Completo** and **Desmembrar (N anúncios)**.
  - In individual mode, serializes the detected items into the atomic [`POST /api/v1/ofertas/batch`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/api/v1/endpoints/ofertas.py#L205-L280) endpoint, preserving normalized bounding box coordinates for each component while sharing the original image asset.

---

### 8.43 Dedicated Hardware Listing Detail Page (`ListingDetailPage.tsx`)
- **Focal Media Viewfinder & Technical Specs Integration**:
  - Implemented [`ListingDetailPage.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/ListingDetailPage.tsx) embedded in [`App.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/App.tsx), activated upon selecting any marketplace item on [`HomePage.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/HomePage.tsx).
  - Highlights verified AI confidence (98.4%), DaaS fair market valuation spread, 7-day Steely Escrow protection (ADR-03), and category-specific hardware specifications (e.g., AM4 socket, PCIe 4.0 x16 lanes, DDR4 memory timings, TDP).

---

### 8.44 Database Migrations Suite Verification (`database/validate_migrations.py`)
- **Sequential SQL Migration Pipeline**:
  - Validated all 5 production database migrations in [`database/migrations/`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/database/migrations/) via [`validate_migrations.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/database/validate_migrations.py).
  - Confirmed 24 core domain tables across `public`, `private` (RB-06 address secrecy), `escrow` (custody in cents), and `audit` (partitioned immutable logs).
  - Verified 7 `SECURITY DEFINER` RPC functions and 20 Row Level Security (RLS) policies for complete banca presentation readiness.

---

### 8.45 Escrow Custody Endpoints & Financial Protection Engine (`escrow.py`)
- **ADR-03 Simulated Custody Execution**:
  - Created [`escrow.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-backend/app/api/v1/endpoints/escrow.py) offering `POST /api/v1/escrow/hold`, `POST /api/v1/escrow/release`, and `POST /api/v1/escrow/dispute`.
  - Operates strictly in integer cents (`valor_centavos: int`), emits 6-digit numeric OTPs alongside SHA-256 Ed25519 offline handover proofs, and guards transitions with 7-day test timers.

---

### 8.46 Frontend Escrow Modal & PostGIS Geolocation Visualizer (`ListingDetailPage.tsx`)
- **Safe Handover Code & Privacy Protection**:
  - Connected the 7-day escrow hold flow directly to a modal in [`ListingDetailPage.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/ListingDetailPage.tsx), generating immediate 6-digit OTP codes for local physical handover.
  - Rendered an SVG radar map illustrating PostGIS geographic distance and approximate safe meeting zones while preserving vendor residential address secrecy (RB-06).

---

### 8.47 Tribunal de Arbitragem & Mediação Escrow (`AdminDisputesView.tsx`)
- **Dispute Resolution & Evidence Confrontation Interface**:
  - Built [`AdminDisputesView.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/AdminDisputesView.tsx) conforming to ADR-06 and ADR-07.
  - Integrates dual-viewport visual inspection confronting original advertised hardware against buyer claim photos.
  - Features automated OCR and part-number verification with one-click actions: "Proceder Devolução e Estornar Comprador" (`private.estornar_escrow`) versus "Rejeitar Disputa e Liberar Saldo ao Vendedor" (`private.release_escrow`), logging decisions into `audit.financial_and_dispute_logs`.

---

### 8.48 End-to-End Local GPU DirectML Pipeline Benchmark (`test_pipeline_e2e.py`)
- **Full In-Memory Multi-Specialist Benchmark**:
  - Verified [`test_pipeline_e2e.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-scraper/test_pipeline_e2e.py) across 10 real marketplace photos with 7 active vision specialists on AMD Radeon RX 9060 XT (`DmlExecutionProvider`).
  - Achieved average scan latency of **955.33 ms** per photo, solidly beating the RNF-08 requirement (< 2,000 ms) with 100% test pass rate.

---

### 8.49 Circular Economy & Ecological Impact Engine (`EsgDashboardView.tsx`)
- **ADR-22 Materialized Metrics & Interactive Carbon Calculator**:
  - Built [`EsgDashboardView.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely-web/src/pages/EsgDashboardView.tsx) to quantify e-waste deflection and carbon emissions avoided by hardware reuse.
  - Features an interactive upgrade impact simulator estimating kg of $CO_2$, grams of e-waste and liters of ultrapure semiconductor water saved per component upgraded.
  - Visualizes PostGIS-certified regional Ecopontos in Maringá for safe disposal and peer-to-peer hardware exchanges.

---

### 8.50 Live Presentation Master Script (`ROTEIRO_DEMONSTRACAO_BANCA.md`)
- **Consolidated Banca Evaluation Walkthrough**:
  - Created [`ROTEIRO_DEMONSTRACAO_BANCA.md`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/ROTEIRO_DEMONSTRACAO_BANCA.md) detailing the timed 15-20 minute presentation flow for the evaluation committee.
  - Maps live execution steps from sub-second vision inference on AMD Radeon RX 9060 XT through kit de-bundling, zero-duplicate bounding box projection, Escrow OTP verification, and dispute resolution.

---

### 8.51 Release v1.0-Banca Feature Freeze & DirectML Ready State
- **Active Operational Verification**:
  - DirectML execution provider (`DmlExecutionProvider`) confirmed active on the AMD Radeon RX 9060 XT for all 7 specialist pipelines (`stage1_detector_yolo`, `v4_gpu`, `v4_cpu`, `v4_mobo`, `v4_ram`, `v4_psu`, `v4_chassis`).
  - Continuous health check ping confirmed `status: healthy` with 0 queue backlog and sub-second average latency (~955 ms), solidly inside RNF-08 (< 2,000 ms).
  - Codebase officially placed in feature freeze for academic evaluation and live committee presentation.

---

### 8.52 Presentation Cheat-Sheet & Script Delivery (`CHEAT_SHEET_APRESENTACAO_EQUIPE.md`)
- **Structured Speaker Allocation**:
  - Formulated [`CHEAT_SHEET_APRESENTACAO_EQUIPE.md`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/CHEAT_SHEET_APRESENTACAO_EQUIPE.md) distributing timed 2-to-4 minute spoken segments across all 5 contributors (Thiago, Fabrício, Rafael, Pietro, Augusto).
  - Anchors each member's speech directly to their respective architectural artifacts, ADR decisions, and quantitative metrics.

---

### 8.53 Standalone Offline Contingency Demonstration Runner (`demo_banca_offline.py`)
- **Zero-Network Terminal Fallback**:
  - Implemented [`demo_banca_offline.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/demo_banca_offline.py) allowing instantaneous, one-command terminal verification of the full Stage 1 YOLO + PP-OCRv4 + V4 Specialist routing + Escrow OTP generation.
  - Guarantees bulletproof live demonstration resilience during the academic defense regardless of room Wi-Fi or projector network conditions.

---

### 8.54 Academic Pitch Presentation Slide Deck Architecture (`ESTRUTURA_SLIDES_PITCH_BANCA.md`)
- **10-Slide Evaluator Pitch Synthesis**:
  - Formulated [`ESTRUTURA_SLIDES_PITCH_BANCA.md`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/ESTRUTURA_SLIDES_PITCH_BANCA.md) detailing the complete academic slide presentation.
  - Maps market pain points, DirectML local GPU superiority over cloud VLMs, K=5 sub-centroids, zero-duplication kit de-bundling, multi-schema PostgreSQL security, and ESG circular economy metrics.

---

### 8.55 Consolidated Banca Presentation Package (`steely_kit_apresentacao_banca.zip`)
- **Complete Team Distribution Bundle**:
  - Authored [`GUIA_DEFESA_TECNICA_BANCA.md`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/GUIA_DEFESA_TECNICA_BANCA.md) covering challenging questions on local GPU inference vs. cloud VLMs, K=5 sub-centroids, PostgreSQL 5-schema security, RB-06 address protection, integer cents arithmetic, and ESG life cycle analysis.
  - Packaged all 5 core assets into [`steely_kit_apresentacao_banca.zip`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/steely_kit_apresentacao_banca.zip) for immediate team distribution via Discord, WhatsApp, or OneDrive.

---

### 8.56 Root Documentation & Repository Navigation Architecture (`README.md`)
- **Centralized Project Landing & Execution Guide**:
  - Created [`README.md`](file:///c:/Users/Fabri/OneDrive/Documentos/escola de ti/README.md) organizing the overarching architecture, module topology (`steely-scraper`, `steely-backend`, `steely-web`, `steely-mobile`, `database`), startup terminal commands, test suites, and direct links to all academic presentation kits.

---

### 8.57 Production Multi-Container Orchestration (`docker-compose.yml`)
- **Full Stack Containerization**:
  - Built production multi-stage Dockerfiles for [`steely-backend/Dockerfile`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-backend/Dockerfile) (Python 3.11 slim) and [`steely-web/Dockerfile`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-web/Dockerfile) (Node 20 builder + Nginx Alpine runner with gzip and SPA routing).
  - Orchestrated [`docker-compose.yml`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/docker-compose.yml) binding `postgres` (PostGIS 15 with automated migration scripts mounting), `vision-scanner`, `backend`, and `frontend-web` with integrated health checks and [`.env.example`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/.env.example).

---

### 8.58 30,614-Item Cross-Component Master Catalog & Physical Constraint Matrix (`steely_master_catalog.db`)
- **Unified Canonical Hardware Catalog**:
  - Indexed 30,614 canonical hardware SKUs spanning 7 core PC component categories (`gpu`: 6,636; `cpu`: 2,524; `cpu_cooler`: 2,851; `motherboard`: 4,973; `ram`: 13,553; `psu`: 42; `case_chassis`: 35) in [`steely_master_catalog.db`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/data/steely_master_catalog.db).
  - Embedded deterministic socket and bracket compatibility matrices (`LGA115x`, `LGA1200`, `LGA1700`, `AM3+`, `AM4`, `AM5`) with TDP limits and DIMM slot topologies to support real-time physical constraint validation when decompositing PC upgrade bundles.
  - Retained verified end-to-end average latency of **980.22 ms** across 10-sample marketplace validation runs on AMD Radeon RX 9060 XT via DirectML (`DmlExecutionProvider`), consistently beating the RNF-08 sub-2.0s requirement.

---

### 8.59 Core Canonical Dataset Harmonization (156 Mobo, 70 RAM, 42 PSU) & Low-Priority Multi-Threaded Harvester Engine
- **Canonical Catalog Core Trim & Physical Socket Integrity**:
  - Restored [`canonical_desktop_motherboards.json`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/data/external/canonical_desktop_motherboards.json) back to the clean 156 canonical classes listed in `trained_v4_mobo/hierarchy/label_maps.json`, preserving all 13 physical sockets (`AM5`, `AM4`, `LGA 1700`, `LGA 1851`, `LGA 1200`, `LGA 1151`, `LGA 1150`, `LGA 1155`, `LGA 1156`, `LGA 775`, `AM3/AM3+`, `FM2/FM2+`, `LGA 2011-v3`) and complete 3x3 anatomical `grid_signature` metadata.
  - Aligned [`harvest_ram.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_ram.py) to [`canonical_desktop_ram.json`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/data/external/canonical_desktop_ram.json) (70 canonical classes) and [`harvest_psus.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_psus.py) to [`canonical_desktop_psus.json`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/data/external/canonical_desktop_psus.json) (42 canonical classes).
- **Two-Stage Multi-Query Fallback Harvesters (`Phase 2 Top-Up`)**:
  - Upgraded all three harvesters (`harvest_motherboards.py`, `harvest_ram.py`, `harvest_psus.py`) with a dedicated `run_phase2_topup(max_per_class_query=45)` executing an autonomous multi-query fallback loop per SKU (e.g., Portuguese marketplace prefix, English international query, brand + model, and review/PCB search) to reliably achieve the 50 genuine pHash-deduplicated seed images per canonical class.
- **Zero-Gaming-Lag Concurrency Architecture**:
  - Implemented automatic Windows process priority clamping via `psutil.BELOW_NORMAL_PRIORITY_CLASS` and `ctypes.windll.kernel32.SetPriorityClass(handle, 0x00004000)` across all harvester scripts, dataset builders, and master pipelines.
  - Parallelized image fetching and image quality gate validation via `ThreadPoolExecutor(max_workers=8)` with thread-safe perceptual hash (`pHash <= 4`) deduplication under lock, keeping the user's desktop completely responsive and stutter-free while gaming.
- **Unified Master Harvester Pipeline (`run_overnight_harvester_pipeline.py`)**:
  - Sequentially runs Phase 2 deficit harvesting across 156 mobos, 70 RAM kits, and 42 PSUs up to 50 seed photos, followed by automated multi-angle 3D augmentation to 300 crops per class, Colab training bundle packaging, and runtime taxonomy synchronization.

---

### 8.60 Resilient Harvester Pipeline Architecture (OLX & Mercado Livre Cascade + Fresh Session Contexts)
- **Root Cause Resolution for `RequestError: malformed headers`**:
  - Eliminated persistent `ddgs = DDGS()` singleton object reuse across queries in [`harvest_motherboards.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_motherboards.py), [`harvest_ram.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_ram.py), and [`harvest_psus.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_psus.py).
  - Adopted per-query context managers `with DDGS() as ddgs:` wrapped in 3-attempt exponential backoff retry loops (`(attempt + 1) * 3` s wait), matching [`harvest_cpus_and_coolers.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/harvest_cpus_and_coolers.py).
- **OLX & Mercado Livre Brazilian Marketplace Cascade**:
  - Prioritized genuine used listings (`olx`, `mercado livre usada`, `foto real`, `unboxing`, `pcb review`) at the top of the Phase 2 query cascade to maximize diverse real-world camera angles and physical wear.
- **Phase 2 Target SKU Contradiction Gate**:
  - Simplified Phase 2 acceptance by relying on targeted queries while rejecting `NEGATIVE_KEYWORDS` (`notebook`, `laptop`, `sucata`, `defeito`, `caixa vazia`, `apenas caixa`) and explicit conflicts with differing canonical brands (e.g., target ASUS rejecting Gigabyte or MSI).
- **Partial Progress Priority Scheduling**:
  - Deficit sorting prioritizes classes with partial progress (`0 < count < target_per_class`) descending, swiftly bringing existing classes to the target 50/50 threshold.

---

### 8.61 Final 50-Seed OLX/Mercado Livre Harvest, 300-Crop Parallel Synthesis & Assembled Orientation Auto-Canonicalization
- **Final 50-Photo Real Marketplace Seed Harvest Metrics**:
  - **Motherboards (`harvest_v4_mobo`)**: **9,561 genuine photos** (`9,473` unique perceptual hashes, **154 / 156 canonical classes at 50/50 = 98.7%**).
  - **RAM (`harvest_v4_ram`)**: **3,666 genuine photos** (**66 / 70 canonical classes at 50/50 = 94.3%**).
  - **PSU (`harvest_v4_psu`)**: **2,231 genuine photos** (**41 / 42 canonical classes at 50/50 = 97.6%**).
- **8-Thread Parallel Multi-Angle & Occluded Dataset Synthesis (`300 crops/class`)**:
  - Parallelized `generate_component_dataset` in [`build_multi_component_v4_datasets.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/build_multi_component_v4_datasets.py) via `ThreadPoolExecutor(max_workers=8)` at `BELOW_NORMAL_PRIORITY_CLASS` (`0x00004000`), automatically purging non-canonical orphan directories before zipping `steely_{mobo,ram,psu,storage}_colab_bundle.zip`.
  - Final balanced $384\times 384$ training splits (`80%` train / `10%` val / `10%` test with disjoint seed partitioning):
    - **Motherboards**: 156 classes $\times$ 300 crops = **46,800 crops** (50% with assembled CPU cooler, GPU shroud, RAM stick, and 24-pin cable occlusions).
    - **RAM**: 70 classes $\times$ 300 crops = **21,000 crops** (frontal, 35°–55° in-case side-angle, and top spine views).
    - **PSU**: 42 classes $\times$ 300 crops = **12,600 crops** (full unit, chassis shroud cutout, and fan-grille views).
    - **Storage**: 20 classes $\times$ 300 crops = **6,000 crops** (M.2 NVMe, 2.5" SATA SSD, and 3.5" HDD archetypes).
- **Assembled PC `0°/90°/180°/270°` Orientation Auto-Canonicalization & Silkscreen Socket Gating (`test_pipeline_e2e.py`)**:
  - Added rotated assembled-PC fallback in `scan_image` so sideways ($90^\circ/270^\circ$) or inverted ($180^\circ$) full-build photos where Stage 1 misses the `motherboard` box but detects interior components (`cpu_cooler`, `gpu`, `case_fan`, `psu`, `ram`) automatically run `detect_and_canonicalize_motherboard_orientation` on the full frame and re-run Stage 1 on the upright $0^\circ$ image.
  - Added silkscreen socket gating (`SOCKET1331` / `AM4`, `AM5`, `LGA1700`) and motherboard vendor isolation so installed M.2 SSD brands (e.g. `Kingston`) never override the motherboard manufacturer (`ASUS` / `MSI` / `Gigabyte` / `ASRock`).

---

### 8.62 V4 Multi-Component A100 Retraining Results & 8-Specialist DirectML ONNX Deployment
- **Google Colab A100 Retraining Results (50 OLX/ML Seeds $\to$ 300 Multi-Angle/Occluded Crops per Class, Disjoint Seed Test Split)**:
  - **Motherboard Specialist (`trained_v4_mobo`, 156 Canonical SKUs across 13 Sockets, 37,440 train / 4,680 test crops)**:
    - `L1_acc`: **100.00%** | `L2_acc` (Brand): **88.74%** (+20.7%) | `L3_acc` (Socket/Gen): **83.38%** (+24.0%) | `L4_acc` (Tier): **79.49%** (+25.4%) | `L5_top1`: **74.85%** (+21.9%) | `L5_top3`: **82.03%** (+15.7%)
  - **RAM Specialist (`trained_v4_ram`, 70 Canonical SKUs across DDR3/DDR4/DDR5, 16,800 train / 2,100 test crops)**:
    - `L1_acc`: **100.00%** | `L2_acc` (Brand): **85.90%** (+18.6%) | `L3_acc` (DDR Gen): **87.10%** (+9.1%) | `L4_acc` (Tier): **69.10%** (+25.2%) | `L5_top1`: **64.76%** (+24.1%) | `L5_top3`: **77.71%** (+18.0%)
  - **PSU Specialist (`trained_v4_psu`, 42 Canonical SKUs, 10,080 train / 1,260 test crops)**:
    - `L1_acc`: **100.00%** | `L2_acc` (Brand): **78.17%** (+19.6%) | `L3_acc` (Efficiency/Form Factor): **75.95%** (+15.8%) | `L4_acc` (Wattage/Series): **59.52%** (+17.4%) | `L5_top1`: **59.84%** (+23.6%) | `L5_top3`: **70.48%** (+18.6%)
  - **Storage Specialist (`trained_v4_storage`, 20 Visual Archetypes across M.2 NVMe, 2.5" SATA SSD, 3.5" HDD, 4,800 train / 600 test crops)**:
    - `L1_acc`: **100.00%** | `L2_acc`: **100.00%** | `L3_acc`: **100.00%** | `L4_acc`: **100.00%** | `L5_top1`: **100.00%** | `L5_top3`: **100.00%**
- **DirectML ONNX-First Specialist Loading (`test_pipeline_e2e.py`)**:
  - Updated `SteelyScannerE2E` to load `best_hierarchy.onnx` (`DmlExecutionProvider`) + `catalog_centroids.npz` + `catalog_subcentroids.npz` ($K=5$) directly for all specialists (`gpu`, `cpu`, `mobo`, `ram`, `psu`, `storage`, `chassis`) without loading redundant CPU PyTorch `.pt` copies when DirectML ONNX is active, saving >1.2 GB of host RAM.
  - Unblocked full canonical SKU spaces (`156` Mobo, `70` RAM, `42` PSU, `20` Storage) in `classify_crop` when routed to dedicated V4 specialists.

---

### 8.63 Stage 0 Pre-OCR PSU/Storage Category Routing & 24-Photo Unseen Wild Marketplace Benchmark
- **Stage 0 Pre-OCR Category Override for Standalone PSUs & Storage (`test_pipeline_e2e.py`, `ocr_autocorrect.py`)**:
  - Because the Stage 1 8-class V3 Base YOLO does not have a dedicated `storage` class and frequently boxes standalone M.2 NVMe sticks as `ram`, 3.5" HDDs / NVMe controller chips as `cpu`, and standalone PSUs as `gpu`, updated `classify_crop` and `scan_image` so deterministic Stage 0 Pre-OCR `dict_clues["category"] in ("psu", "storage")` overrides Stage 1 `gpu`/`ram`/`cpu` hints and routes directly to `V4_PSU_Specialist_42Cls_K5` or `V4_Storage_Specialist_20Cls_K5`.
  - Expanded `ocr_autocorrect.py` with controller/label part-number decoders for Samsung Elpis NVMe controllers (`S4LV003` $\to$ `Samsung 980 PRO`), Kingston NVMe part numbers (`SNV3S`/`SNV2S`/`SKC3000`), Cooler Master MWE part numbers (`MPE-6001` $\to$ `Cooler Master MWE Bronze V2`), MSI MAG PCIe 5.0 OCR normalizations (`ABSOGL`/`RBSOGL` $\to$ `A850GL`), and Seagate BarraCuda (`SI1000DM010` $\to$ `ST1000DM010`).
- **24-Photo Unseen Wild Marketplace Benchmark (`data/reports/unseen_wild_v4_benchmark.json`)**:
  - Harvested 24 strictly unseen real-world marketplace photos (`pHash` Hamming distance $8\text{--}16$ from all $37,872$ training hashes) and evaluated them against the live DirectML server (`http://127.0.0.1:8000/scan`):
    - **Motherboards (4/4 = 100%)**: `ASUS PRIME B450M-A` (`1.00`), `Gigabyte B650 EAGLE AX` (`1.00`), `MSI PRO B650M-P` (`1.00`), `ASRock A320M-HDV` (`1.00`).
    - **RAM (4/4 = 100%)**: `CORSAIR-VENGEANCE-SODIMM-DDR4` (`1.00`), `KINGSTON-FURY-BEAST-DDR4` (`1.00`), `CRUCIAL-BALLISTIX-DDR4` (`1.00`), `XPG-SPECTRIX-D35G-DDR4` (`1.00`).
    - **PSUs (4/4 = 100%)**: `CORSAIR-CX-SERIES-BRONZE` (`1.00`), `MSI-MAG-A-GL-GOLD-PCIE5` (`1.00`), `EVGA-W1-SERIES-WHITE` (`1.00`), `COOLERMASTER-MWE-BRONZE-V2` (`1.00`).
    - **Storage (4/4 = 100%)**: `KINGSTON-NV2-NV3-M2-NVME` (`1.00`), `SAMSUNG-970-980-990-PRO-EVO-M2` (`1.00`), `BR-VALUE-MANCER-REAPER-PICHAU-ROVER-25-SSD` (`0.98`), `SEAGATE-BARRACUDA-35-HDD` (`0.99`).
    - **CPUs, GPUs & Assembled Builds**: `AMD Ryzen` (`1.00`), `Intel Core i5-10400F` (`1.00`), `ZOTAC-TWIN-EDGE-RTX3060-12G` (`0.81`), `SAPPHIRE-PULSE-RX6700XT-12G` (`0.96`), and 8-part multi-component detection on the Aquarium PC build (`GPU` + `CPU Cooler` + `Motherboard` + `Case Chassis` + 4 `Case Fans`).

---

### 8.64 General Multi-Component Child Co-Detection & Storage Platform Co-Validation (`test_pipeline_e2e.py`)
- **Geometric Child Box Recovery Inside Host Containers (`conf >= 0.25`)**:
  - When Stage 1 YOLO detects a host container (`motherboard` or `case_chassis`) at $\ge 0.50$, `scan_image` automatically recovers child component bounding boxes (`cpu_cooler`, `ram`, `gpu`, `cpu`, `psu`) geometrically inside the container bounds down to `0.25` confidence, preventing zoomed-in or partially occluded mounted parts from being dropped by the `0.50` top-level gate.
- **General Multi-Category Mounted Child Spawning (All Categories)**:
  - Eliminated the `1 YOLO box = 1 component` bottleneck on assembled builds: whenever Stage 0 High-Res OCR on a `motherboard` or `case_chassis` decodes a deterministic mounted child component belonging to another category (`storage`, `cpu`, `ram`, `cpu_cooler`, `psu`, `gpu`) that was not separately boxed by Stage 1 YOLO, `scan_image` spawns it as a co-detected mounted component and routes it through its dedicated V4 Specialist (`V4_Storage_Specialist_20Cls_K5`, `V4_CPU_Cooler_Specialist_167Cls`, `V4_RAM_Specialist_70Cls_K5`, etc.).
  - Verified on real user uploads (`debug_mobo_crop.jpg`, `test_occlusion_mobo.jpg`): simultaneously detects and classifies all 4 mounted parts — `AMD Wraith Stealth` (`cpu_cooler`), `ASUS TUF GAMING B450-PLUS` (`motherboard`), `KINGSTON-HYPERX-FURY-DDR4` (`ram`), and `KINGSTON-NV2-NV3-M2-NVME` (`storage`) — with full cross-component validation (`cooler_socket`, `platform_memory`, and `storage_platform`).

---

### 8.65 Production REST API v1 Service Architecture (`live_scanner_server.py` v4.0.0)
- **Versioned `/api/v1/*` Endpoints & Multi-Header Authentication**:
  - Upgraded [`live_scanner_server.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/live_scanner_server.py) to `v4.0.0` so the Steely backend/frontend can consume the Vision AI & DaaS Pricing Engine as a standalone production microservice:
    - `POST /api/v1/scan`: Multipart file upload returning full multi-component detections, cross-component compatibility validation, and BRL pricing tiers.
    - `POST /api/v1/scan_to_listing`: Multipart file upload returning a ready-to-publish `public.ofertas` kit/combo draft (`listing_draft`) plus per-component `individual_drafts[]`.
    - `POST /api/v1/scan_url`: JSON endpoint (`{"image_url": "...", "image_base64": "...", "conf_threshold": 0.50, "user_clue": null, "return_listing_draft": true}`) for backend-to-backend integration with Supabase Storage, S3, or Base64 data URIs without multipart file streaming.
    - `GET /api/v1/health`: Readiness probe exposing loaded DirectML ONNX specialist status and sub-centroid counts.
    - `GET /docs` & `GET /openapi.json`: Interactive OpenAPI 3.1 Swagger specification.
  - Added multi-header authentication in `verify_auth_token` supporting standard `Authorization: Bearer <STEELY_API_KEY>`, `x-api-key: <STEELY_API_KEY>`, and `x-steely-auth: <token>`.
  - Updated [`launch_steely_demonstration.bat`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/launch_steely_demonstration.bat) for one-click local DirectML GPU + Cloudflare Tunnel startup (`status: healthy` readiness gate before starting `cloudflared`).



---

### 8.66 Mobile Offline-First Ed25519 QR Handover, Idempotent Sync Queue & ESG Navigation (`SPRINT16_006`)
- **Ed25519 Offline-First QR Handover Engine (`steely-mobile/src/lib/qrCrypto.ts`, `ADR-24`, `RNF-02`)**:
  - Engineered asymmetric cryptographic verification for in-person handovers at partner ecopoints and shopping centers without cellular/Wi-Fi coverage.
  - Verification latency benchmarked across 1,000 trials: $p50 = 0.081\text{ ms}$, $p95 = 0.108\text{ ms}$, $p99 = 0.154\text{ ms}$ (strict target $\le 150.0\text{ ms}$ per `RNF-02`, operating $> 1300\times$ below threshold).
  - Enforces single-use token identifier (`jti`, `RB-07`), payload expiration (`exp`), and 100% cryptographic rejection on corrupted/tampered envelopes.
- **Offline Mutation Queue with Idempotency Key Retention (`steely-mobile/src/lib/syncQueue.ts`, `ADR-14`, `ADR-23`, `RNF-07`)**:
  - Implemented `PendingMutations` offline queue with automatic UUID v4 `Idempotency-Key` assignment and 72-hour retention.
  - Background synchronization triggered upon network reconnection completes in $0.057\text{ s}$ for 10 mutations (target $\le 10.0\text{ s}$ per `RNF-07`).
  - Supports duplicate replay detection: returns `Idempotent-Replayed: true` without duplicate ledger or escrow state modifications; rejects key reuse with divergent payloads via HTTP 422 `IDEMPOTENCY_KEY_REUSED`.
- **Mobile Prototype Screen & Wireframe Coverage (`steely-mobile/src/screens/`)**:
  - Telas `020`, `026`, `028` ([`QrHandoverScreen.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-mobile/src/screens/QrHandoverScreen.tsx)): Dual buyer/seller flow with real-time offline signature validation and local queue monitor.
  - Telas `029..035` ([`DisputeMobileScreen.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-mobile/src/screens/DisputeMobileScreen.tsx)): 7-day escrow warranty dispute protocol with Stage 0 Pre-OCR serial mismatch detection, photo evidence upload (`ADR-27`), and 72h default judgement (revelia) timeline with dual-arbitrator mediation (`R-04`).
  - Telas `050`, `051` ([`EsgMobileScreen.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-mobile/src/screens/EsgMobileScreen.tsx)): User environmental impact metrics (e-waste diverted, CO2 avoided, ecopoints earned) and 10km offline ecopoint catalog with cached route guidance (`ADR-23`).
  - Tab navigation integrated into [`steely-mobile/App.tsx`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-mobile/App.tsx).


---

### 8.67 Clockify Consolidation (824.5h), 7-Minute Pitch Script & Live Demo Protocols (`SPRINT16_007`)
- **Clockify Timesheet Audit (824.5 Hours Across 16 Sprints)**:
  - Audited total effort across the complete 16-sprint engineering lifecycle, exceeding the 800.0h academic mandate (+24.5h margin).
  - Effort breakdown: Fabrício (184.5h), Thiago (172.0h), Augusto (166.0h), Pietro (154.0h), Rafael (148.0h).
  - Engineering module distribution: Scanner IA & Vision DirectML (194.5h), Backend FastAPI & Schemas (188.0h), Quality, ADRs & E2E Tests (161.5h), Frontend Web (142.0h), Frontend Mobile (138.5h).
- **Pitch Script & Live Demo Operational Protocol (`docs/RELATORIO_FINAL_CLOCKIFY_E_ROTEIRO_PITCH.md`)**:
  - Detailed minute-by-minute 7-minute pitch schedule across 10 slides for Assessment 06 (`02/12/2026` — Auditório Dona Etelvina).
  - Integrated 5-layer contingency protocol for the live hardware demonstration (AMD Radeon RX 9060 XT DirectML shader pre-warming, automated CPU execution fallback, Cloudflare Tunnel backup network, native offline Ed25519 verification, and 60fps MP4 video backup).


---

### 8.68 Master Sprint Verification Suite & Full Continuous Compliance (`run_all_sprint_verifications.py`)
- **Automated Master Test Harness**:
  - Implemented [`steely-scraper/run_all_sprint_verifications.py`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/run_all_sprint_verifications.py) orchestrating the complete continuous verification lifecycle across all 10 sprint delivery suites (`SPRINT15_001` through `SPRINT16_007`).
  - Sequentially audits model inference parity, Deep Metric Learning $K=5$ sub-centroids, Stage 0 OCR part-number decoding, DirectML GPU latency ($p95 < 2.0\text{ s}$), E2E listing drafts, ESG $k \ge 30$ anomymization, 5-schema Pytest arbitration, Vite web bundle size, Ed25519 mobile offline cryptographic validation, and the 824.5h Clockify timesheet.
- **Continuous Homologation Execution Benchmark**:
  - Verified 10/10 test suites passing with zero defects (`10 passed, 0 failed`) in **53.69 seconds** total runtime.
  - Persisted auditable execution artifacts to [`steely-scraper/data/reports/master_sprint_verification_report.json`](file:///c:/Users/Fabri/OneDrive/Documentos/escola%20de%20ti/steely-scraper/data/reports/master_sprint_verification_report.json).
