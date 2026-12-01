"""
Steely Scanner IA - Component Visual Analyzers (Pure NumPy / PIL)
================================================================

Deterministic, ultra-fast visual heuristic analyzers for hardware components:
1. analyze_psu_visual_and_cables:
   - Determines placement mode ('loose_or_window_visible' vs 'in_case_shroud_hidden').
   - Inspects cable exit zone + Motherboard 24-pin ATX + GPU PCIe power connector.
   - Categorizes cable archetype ('ketchup_mustard_oem', '12vhpwr_or_custom_braided', 'flat_black_mainstream').
2. analyze_ram_visual_archetype:
   - Form factor ('SO-DIMM' vs 'DIMM') via aspect ratio.
   - Bare green PCB vs heatspreader, RGB lightbar detection, and heatsink color archetype.
3. analyze_storage_visual_archetype:
   - Form factor ('M.2 2280 NVMe SSD', '3.5-inch Desktop HDD', '2.5-inch SATA SSD').
   - Stamped metallic HDD platter cover vs uniform 2.5" SSD shell.
"""

from typing import Any, Dict, Optional, Tuple
import numpy as np
from PIL import Image


# ==============================================================================
# 1. PSU IN-CASE SHROUD & CABLE ARCHETYPE ANALYZER
# ==============================================================================
def analyze_psu_visual_and_cables(
    pil_psu_crop: Image.Image,
    pil_mobo_crop: Optional[Image.Image] = None,
    pil_gpu_crop: Optional[Image.Image] = None,
) -> Dict[str, Any]:
    """
    Analyzes a PSU detection crop and optional Motherboard/GPU crops:
      1. Determines placement mode:
         - 'in_case_shroud_hidden': Very low texture variance and dark solid surface across >65% of crop.
         - 'loose_or_window_visible': PSU label, fan grille, or modular sockets clearly exposed.
      2. Inspects cable exit zone, 24-pin ATX zone, and PCIe power connector zone:
         - 'ketchup_mustard_oem': Bright yellow + bright red wires (>2.2% threshold).
         - '12vhpwr_or_custom_braided': MSI yellow-tipped 12VHPWR connector or high-contrast comb tracks.
         - 'flat_black_mainstream': Uniform flat ribbon or all-black braided sleeving.
    """
    default_res = {
        "placement_mode": "loose_or_window_visible",
        "cable_archetype": "flat_black_mainstream",
        "yellow_red_wire_pct": 0.0,
        "inferred_tier_hint": "Tier B/C / Mainstream (80+ Bronze/Gold Flat Black Ribbons or Braided)",
        "has_shroud": False,
        "shroud_coverage_pct": 0.0,
    }

    if pil_psu_crop is None:
        return default_res

    try:
        psu_rgb = pil_psu_crop.convert("RGB")
        pw, ph = psu_rgb.size
        if pw < 8 or ph < 8:
            return default_res

        psu_arr = np.array(psu_rgb, dtype=np.float32)

        # ------------------------------------------------------------------
        # 1. Placement Mode: In-Case Shroud Hidden vs Loose / Window Visible
        # ------------------------------------------------------------------
        # Grayscale luminance (Rec. 601)
        lum = 0.299 * psu_arr[..., 0] + 0.587 * psu_arr[..., 1] + 0.114 * psu_arr[..., 2]

        # Divide into an 8x8 block grid to measure local texture variance
        grid_rows, grid_cols = 8, 8
        r_step = max(1, ph // grid_rows)
        c_step = max(1, pw // grid_cols)

        shroud_blocks = 0
        total_blocks = 0

        for r in range(grid_rows):
            r_start = r * r_step
            r_end = min(ph, (r + 1) * r_step)
            if r_start >= r_end:
                continue
            for c in range(grid_cols):
                c_start = c * c_step
                c_end = min(pw, (c + 1) * c_step)
                if c_start >= c_end:
                    continue

                patch = lum[r_start:r_end, c_start:c_end]
                patch_mean = float(np.mean(patch))
                patch_std = float(np.std(patch))

                # Shroud criteria: dark solid painted metal/plastic with very low texture variance
                # (shroud surfaces are flat matte black/gray: low std < 16.0 and dark lum < 85.0)
                if patch_std < 16.0 and patch_mean < 85.0:
                    shroud_blocks += 1
                total_blocks += 1

        shroud_pct = (shroud_blocks / max(1, total_blocks)) * 100.0
        placement_mode = "in_case_shroud_hidden" if shroud_pct >= 65.0 else "loose_or_window_visible"

        # ------------------------------------------------------------------
        # 2. Cable Inspection Zones
        # ------------------------------------------------------------------
        # Zone A: PSU cable exit / lower right corner (x in 0.55..1.0, y in 0.35..1.0)
        psu_exit_box = (int(pw * 0.55), int(ph * 0.35), pw, ph)
        psu_cable_crop = psu_rgb.crop(psu_exit_box)

        cable_crops = [("psu_exit", psu_cable_crop)]

        # Zone B: Motherboard 24-pin ATX connector zone (x in 0.80..0.98, y in 0.18..0.58)
        if pil_mobo_crop is not None:
            mw, mh = pil_mobo_crop.size
            if mw >= 16 and mh >= 16:
                atx_box = (int(mw * 0.80), int(mh * 0.18), int(mw * 0.98), int(mh * 0.58))
                cable_crops.append(("mobo_atx24", pil_mobo_crop.convert("RGB").crop(atx_box)))

        # Zone C: GPU PCIe power connector zone (x in 0.65..0.95, y in 0.0..0.28)
        has_gpu_zone = False
        gpu_pcie_crop = None
        if pil_gpu_crop is not None:
            gw, gh = pil_gpu_crop.size
            if gw >= 16 and gh >= 16:
                pcie_box = (int(gw * 0.65), int(gh * 0.0), int(gw * 0.95), int(gh * 0.28))
                gpu_pcie_crop = pil_gpu_crop.convert("RGB").crop(pcie_box)
                cable_crops.append(("gpu_pcie", gpu_pcie_crop))
                has_gpu_zone = True

        # ------------------------------------------------------------------
        # 3. Color Pixel Counting (Ketchup & Mustard vs 12VHPWR vs Mainstream)
        # ------------------------------------------------------------------
        total_pixels_inspected = 0
        total_yellow_red_count = 0
        zone_max_yellow_red_pct = 0.0

        for zone_name, c_crop in cable_crops:
            c_w, c_h = c_crop.size
            if c_w < 4 or c_h < 4:
                continue
            c_arr = np.array(c_crop, dtype=np.float32)
            c_R, c_G, c_B = c_arr[..., 0], c_arr[..., 1], c_arr[..., 2]

            # Bright yellow wires: R > 170, G > 150, B < 80
            yellow_mask = (c_R > 170) & (c_G > 150) & (c_B < 80)
            # Bright red wires: R > 165, G < 65, B < 65
            red_mask = (c_R > 165) & (c_G < 65) & (c_B < 65)

            yr_count = int(np.sum(yellow_mask | red_mask))
            z_pixels = int(c_w * c_h)
            z_pct = (yr_count / max(1, z_pixels)) * 100.0

            total_yellow_red_count += yr_count
            total_pixels_inspected += z_pixels
            if z_pct > zone_max_yellow_red_pct:
                zone_max_yellow_red_pct = z_pct

        overall_yr_pct = (total_yellow_red_count / max(1, total_pixels_inspected)) * 100.0

        # Check for MSI Yellow-Tipped 12VHPWR or Custom Braided Cables:
        is_12vhpwr_or_custom = False
        if gpu_pcie_crop is not None:
            gp_arr = np.array(gpu_pcie_crop, dtype=np.float32)
            gp_R, gp_G, gp_B = gp_arr[..., 0], gp_arr[..., 1], gp_arr[..., 2]

            # MSI Yellow-tip: concentrated bright yellow clip marker (R > 180, G > 160, B < 60)
            # without accompanying red wires (pure yellow connector safety tip)
            msi_yellow = (gp_R > 180) & (gp_G > 160) & (gp_B < 60)
            msi_red = (gp_R > 160) & (gp_G < 60) & (gp_B < 60)
            msi_yellow_ratio = float(np.mean(msi_yellow)) * 100.0
            msi_red_ratio = float(np.mean(msi_red)) * 100.0

            if msi_yellow_ratio >= 0.8 and msi_red_ratio < 0.2:
                is_12vhpwr_or_custom = True

            # Parallel cable comb / braided texture:
            # Custom sleeved cables exhibit periodic vertical/horizontal intensity bands
            # along the connector header with high standard deviation in edge gradients
            lum_pcie = 0.299 * gp_R + 0.587 * gp_G + 0.114 * gp_B
            grad_x = np.abs(np.diff(lum_pcie, axis=1))
            comb_score = float(np.mean(grad_x > 25.0)) * 100.0
            if comb_score > 18.0 and overall_yr_pct < 1.0:
                is_12vhpwr_or_custom = True

        # Classification decision logic
        if overall_yr_pct > 2.2 or zone_max_yellow_red_pct > 3.2:
            cable_archetype = "ketchup_mustard_oem"
            inferred_tier = "Tier E / OEM Budget (<500W non-modular / generic C3 Tech / Multilaser / K-Mex)"
        elif is_12vhpwr_or_custom:
            cable_archetype = "12vhpwr_or_custom_braided"
            inferred_tier = "Tier A / Enthusiast (ATX 3.0 / PCIe 5.0 12VHPWR or Custom Sleeved Modular)"
        else:
            cable_archetype = "flat_black_mainstream"
            inferred_tier = "Tier B/C / Mainstream (80+ Bronze/Gold Flat Black Ribbons or Braided)"

        return {
            "placement_mode": placement_mode,
            "cable_archetype": cable_archetype,
            "yellow_red_wire_pct": round(float(overall_yr_pct), 2),
            "inferred_tier_hint": inferred_tier,
            "has_shroud": (placement_mode == "in_case_shroud_hidden"),
            "shroud_coverage_pct": round(float(shroud_pct), 1),
        }

    except Exception:
        return default_res


# ==============================================================================
# 2. RAM FORM FACTOR & HEATSINK ARCHETYPE ANALYZER
# ==============================================================================
def analyze_ram_visual_archetype(pil_ram_crop: Image.Image) -> Dict[str, Any]:
    """
    Analyzes a RAM module crop:
      1. Form Factor via Aspect Ratio:
         - 'SO-DIMM' (Laptop): Stockier aspect ratio (< 2.75).
         - 'DIMM' (Desktop UDIMM): Elongated aspect ratio (>= 2.75).
      2. PCB / Heatsink Color & RGB Lightbar:
         - Bare Green PCB: ValueRAM / OEM bare green PCB (G > R+20 and G > B+15).
         - RGB Lightbar: High saturation / high luminance frosted acrylic top edge strip.
         - Heatsink Color: 'white_silver', 'crimson_red', 'black_gunmetal', or 'bare_green_pcb'.
    """
    default_res = {
        "form_factor": "DIMM",
        "aspect_ratio": 3.2,
        "has_heatspreader": True,
        "has_rgb": False,
        "heatsink_color": "black_gunmetal",
        "archetype_hint": "Matte Black / Gunmetal Heatspreader (Kingston Fury Beast / Corsair Vengeance)",
    }

    if pil_ram_crop is None:
        return default_res

    try:
        w, h = pil_ram_crop.size
        if w < 6 or h < 6:
            return default_res

        long_side = max(w, h)
        short_side = max(1, min(w, h))
        aspect_ratio = float(long_side) / float(short_side)

        form_factor = "SO-DIMM" if aspect_ratio < 2.75 else "DIMM"

        # Orient horizontally so width is long_side
        if h > w:
            oriented = pil_ram_crop.convert("RGB").rotate(90, expand=True)
        else:
            oriented = pil_ram_crop.convert("RGB")

        ow, oh = oriented.size
        arr = np.array(oriented, dtype=np.float32)
        R, G, B = arr[..., 0], arr[..., 1], arr[..., 2]

        # ------------------------------------------------------------------
        # A. Bare Green PCB Detection (ValueRAM / Crucial Green / Generic OEM)
        # ------------------------------------------------------------------
        green_mask = (G > R + 20) & (G > B + 15)
        green_pcb_ratio = float(np.mean(green_mask))

        if green_pcb_ratio >= 0.12:
            return {
                "form_factor": form_factor,
                "aspect_ratio": round(aspect_ratio, 2),
                "has_heatspreader": False,
                "has_rgb": False,
                "heatsink_color": "bare_green_pcb",
                "archetype_hint": "ValueRAM / OEM (Bare Green PCB, no heatspreader)",
            }

        # ------------------------------------------------------------------
        # B. RGB Lightbar Detection (Top Edge Strip y in 0.0..0.20)
        # ------------------------------------------------------------------
        top_h = max(2, int(oh * 0.20))
        top_arr = arr[:top_h, :]
        tR, tG, tB = top_arr[..., 0], top_arr[..., 1], top_arr[..., 2]

        top_lum = 0.299 * tR + 0.587 * tG + 0.114 * tB
        top_sat = np.max(top_arr, axis=-1) - np.min(top_arr, axis=-1)

        # Frosted acrylic diffuser: very bright glow (lum > 205) or illuminated rainbow/saturation (sat > 65 & lum > 95)
        rgb_pixels = ((top_lum > 205.0) & (np.max(top_arr, axis=-1) > 215.0)) | ((top_sat > 65.0) & (top_lum > 95.0))
        rgb_pct = float(np.mean(rgb_pixels)) * 100.0
        has_rgb = bool(rgb_pct >= 10.0)

        # ------------------------------------------------------------------
        # C. Heatsink Body Color Classification (y in 0.20..0.85)
        # ------------------------------------------------------------------
        body_start = max(1, int(oh * 0.20))
        body_end = min(oh, int(oh * 0.85))
        body_arr = arr[body_start:body_end, :] if body_start < body_end else arr
        bR, bG, bB = body_arr[..., 0], body_arr[..., 1], body_arr[..., 2]

        body_diff = np.max(body_arr, axis=-1) - np.min(body_arr, axis=-1)

        # White / Silver metallic heatspreader: R,G,B > 155 with low saturation (diff < 30)
        white_mask = (bR > 155.0) & (bG > 155.0) & (bB > 155.0) & (body_diff < 30.0)
        white_ratio = float(np.mean(white_mask))

        # Crimson Red heatspreader: R > 150, G < 60, B < 60
        red_mask = (bR > 150.0) & (bG < 60.0) & (bB < 60.0)
        red_ratio = float(np.mean(red_mask))

        if white_ratio >= 0.22:
            heatsink_color = "white_silver"
            archetype_hint = "White / Silver Metallic Heatspreader (Dominator / T-Force Delta / Trident Z Silver)"
        elif red_ratio >= 0.07:
            heatsink_color = "crimson_red"
            archetype_hint = "Crimson Red Heatspreader (TeamGroup Vulcan Z / G.Skill Ripjaws / Kingston Fury Red)"
        else:
            heatsink_color = "black_gunmetal"
            archetype_hint = "Matte Black / Gunmetal Heatspreader (Kingston Fury Beast / Corsair Vengeance / Ripjaws V)"

        return {
            "form_factor": form_factor,
            "aspect_ratio": round(aspect_ratio, 2),
            "has_heatspreader": True,
            "has_rgb": has_rgb,
            "heatsink_color": heatsink_color,
            "archetype_hint": archetype_hint,
        }

    except Exception:
        return default_res


# ==============================================================================
# 3. STORAGE FORM FACTOR & METALLIC COVER ANALYZER
# ==============================================================================
def analyze_storage_visual_archetype(pil_storage_crop: Image.Image) -> Dict[str, Any]:
    """
    Analyzes a Storage drive detection crop:
      1. Computes aspect ratio (long_side / short_side):
         - 'M.2 2280 NVMe SSD': aspect_ratio >= 2.4 (standard 80x22mm NVMe gumstick).
      2. If aspect_ratio < 2.4 (Desktop HDD vs 2.5" SATA SSD):
         - '3.5-inch Desktop HDD': Stamped silver metallic top cover + circular platter/spindle geometry.
         - '2.5-inch SATA SSD': Uniform rectangular matte plastic or metal shell without spindle recess.
    """
    default_res = {
        "form_factor": "2.5-inch SATA SSD",
        "aspect_ratio": 1.4,
        "has_metallic_hdd_cover": False,
        "storage_interface_hint": "SATA 3.0 (Solid State Drive, 2.5-inch 7mm)",
    }

    if pil_storage_crop is None:
        return default_res

    try:
        w, h = pil_storage_crop.size
        if w < 6 or h < 6:
            return default_res

        long_side = max(w, h)
        short_side = max(1, min(w, h))
        aspect_ratio = float(long_side) / float(short_side)

        # ------------------------------------------------------------------
        # M.2 2280 NVMe / SATA Form Factor
        # ------------------------------------------------------------------
        if aspect_ratio >= 2.4:
            return {
                "form_factor": "M.2 2280 NVMe SSD",
                "aspect_ratio": round(aspect_ratio, 2),
                "has_metallic_hdd_cover": False,
                "storage_interface_hint": "NVMe / PCIe M.2 (2280 form factor)",
            }

        # ------------------------------------------------------------------
        # 3.5" Mechanical HDD vs 2.5" SATA SSD
        # ------------------------------------------------------------------
        arr = np.array(pil_storage_crop.convert("RGB"), dtype=np.float32)
        R, G, B = arr[..., 0], arr[..., 1], arr[..., 2]

        lum = 0.299 * R + 0.587 * G + 0.114 * B
        sat = np.max(arr, axis=-1) - np.min(arr, axis=-1)

        # Stamped silver aluminum metallic plate: high specular luminance (>130) with low saturation (<25)
        silver_mask = (lum > 130.0) & (sat < 25.0) & (R > 125.0) & (G > 125.0) & (B > 125.0)
        silver_pct = float(np.mean(silver_mask)) * 100.0

        # Circular platter/spindle motor contour:
        # In a 3.5" HDD, the center and top half feature high circular/radial luminance contrast
        # caused by the stamped platter chamber lip and central motor spindle recess.
        cen_y1, cen_y2 = int(h * 0.15), int(h * 0.75)
        cen_x1, cen_x2 = int(w * 0.15), int(w * 0.85)
        center_patch = lum[cen_y1:cen_y2, cen_x1:cen_x2] if (cen_y2 > cen_y1 and cen_x2 > cen_x1) else lum
        cen_std = float(np.std(center_patch))

        # 3.5" Desktop HDDs have widespread stamped silver sheet metal cover (silver_pct > 26%)
        # and pronounced geometric stamping/recess variance (cen_std > 28.0)
        has_metallic_hdd_cover = bool(silver_pct >= 26.0 and cen_std >= 25.0)

        if has_metallic_hdd_cover:
            form_factor = "3.5-inch Desktop HDD"
            interface_hint = "SATA 3.0 (Mechanical Platter Hard Disk Drive)"
        else:
            form_factor = "2.5-inch SATA SSD"
            interface_hint = "SATA 3.0 (Solid State Drive, 2.5-inch 7mm)"

        return {
            "form_factor": form_factor,
            "aspect_ratio": round(aspect_ratio, 2),
            "has_metallic_hdd_cover": has_metallic_hdd_cover,
            "storage_interface_hint": interface_hint,
        }

    except Exception:
        return default_res
