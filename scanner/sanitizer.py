"""
Sanitization, Image Quality Gate (STY017-RN02), EXIF Orientation + Removal (STY016-RN02),
PII Redaction (RB-15), and L1-L5 Heuristic Pre-Tagger.
"""

import hashlib
import io
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import imagehash
import numpy as np
from PIL import Image, ImageOps

# ==========================================
# 1. PII Regex Scrubbing (RB-15 / STY016-RN03)
# ==========================================
PII_PATTERNS = [
    # Brazilian CPF (XXX.XXX.XXX-XX)
    (re.compile(r"\b\d{3}\.?\d{3}\.?\d{3}[-.]?\d{2}\b"), "[CPF_REMOVIDO]"),
    # Brazilian CEP (XXXXX-XXX)
    (re.compile(r"\b\d{5}[-.]?\d{3}\b"), "[CEP_REMOVIDO]"),
    # BR Phone (+55 11 9XXXX-XXXX or (11) 9XXXX-XXXX)
    (re.compile(r"(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)?(?:9\d{4}|\d{4})[-.\s]?\d{4}\b"), "[TEL_REMOVIDO]"),
    # US / Int'l Phone
    (re.compile(r"(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b"), "[TEL_REMOVIDO]"),
    # Email Addresses
    (re.compile(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+"), "[EMAIL_REMOVIDO]"),
    # Discord Handles
    (re.compile(r"\b[a-zA-Z0-9_]{2,32}#\d{4}\b"), "[DISCORD_REMOVIDO]"),
]


def scrub_pii(text: Optional[str]) -> str:
    """Masks phone numbers, CPFs, CEPs, emails, and handles from scraped post text."""
    if not text:
        return ""
    cleaned = text
    for pattern, replacement in PII_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned.strip()


# ==========================================
# 2. Heuristic L1-L5 Hierarchy Pre-Matcher
# ==========================================
BRAND_PATTERNS = {
    "ASUS": [r"\basus\b", r"\brog\b", r"\bstrix\b", r"\btuf\b"],
    "MSI": [r"\bmsi\b", r"\bventus\b", r"\bmech\b", r"\btomahawk\b", r"\bmortar\b", r"\bsuprim\b"],
    "Gigabyte": [r"\bgigabyte\b", r"\baorus\b", r"\bwindforce\b", r"\beagle\b", r"\bgaming oc\b"],
    "ASRock": [r"\basrock\b", r"\bsteel legend\b", r"\bchallenger\b", r"\bphantom gaming\b", r"\btaichi\b"],
    "Sapphire": [r"\bsapphire\b", r"\bpulse\b", r"\bnitro\+\b", r"\bnitro\b"],
    "Galax": [r"\bgalax\b", r"\bkfa2\b", r"\b1-click oc\b", r"\bhof\b"],
    "EVGA": [r"\bevga\b", r"\bftw3\b", r"\bxc3\b"],
    "PowerColor": [r"\bpowercolor\b", r"\bred devil\b", r"\bhellhound\b", r"\bred dragon\b", r"\bfighter\b"],
    "XFX": [r"\bxfx\b", r"\bswft\b", r"\bqick\b", r"\bmerc\b", r"\bspeedster\b"],
    "Zotac": [r"\bzotac\b", r"\btwin edge\b", r"\bamp holo\b", r"\bamp extreme\b"],
    "Palit": [r"\bpalit\b", r"\bgamerock\b", r"\bgamingpro\b"],
    "Gainward": [r"\bgainward\b", r"\bghost\b", r"\bphantom\b"],
    "PNY": [r"\bpny\b", r"\bxlr8\b", r"\bverto\b"],
    "Inno3D": [r"\binno3d\b", r"\bichill\b", r"\btwin x2\b"],
    "Colorful": [r"\bcolorful\b", r"\bigame\b", r"\bvulcan\b", r"\bneptune\b", r"\bbattle-ax\b"],
    "MAXSUN": [r"\bmaxsun\b", r"\bicraft\b", r"\bterminator\b"],
    "SOYO": [r"\bsoyo\b", r"\bclassic\b", r"\bmonarch\b"],
    "Peladn": [r"\bpeladn\b", r"\barmor\b", r"\btas\b"],
    "MLLSE": [r"\bmllse\b"],
    "PCYes": [r"\bpcyes\b", r"\bgraffiti\b", r"\bbizon\b"],
    "Mancer": [r"\bmancer\b", r"\bhammer\b"],
    "Yeston": [r"\byeston\b", r"\bsakura\b", r"\bcute pet\b"],
    "Intel": [r"\bintel\b", r"\bcore i[3579]\b", r"\blga\s?1[127]\d\d\b", r"\barc\b", r"\ba750\b", r"\ba770\b", r"\ba580\b", r"\ba380\b"],
    "Gunnir": [r"\bgunnir\b", r"\bphoton\b", r"\bindex\b"],
    "Sparkle": [r"\bsparkle\b", r"\borc\b", r"\btitan\b"],
    "AMD": [r"\bryzen\b", r"\bthreadripper\b", r"\bathlon\b"],
    "Corsair": [r"\bcorsair\b", r"\bvengeance\b", r"\brm\d{3}x?\b"],
    "Kingston": [r"\bkingston\b", r"\bfury\b", r"\bhyperx\b"],
    "G.Skill": [r"\bg\.?skill\b", r"\btrident\s?z\b", r"\bripjaws\b"],
    "XPG": [r"\bxpg\b", r"\bcore reactor\b", r"\bpylon\b", r"\bspectrix\b"],
}

CATEGORY_RULES = [
    ("defect_sample", [r"\bbent pin", r"\bpino torto", r"\boxidada", r"\bcorroded", r"\bburnt\b", r"\bqueimad[ao]\b"]),
    ("gpu", [r"\brtx\s?\d{4}", r"\bgtx\s?\d{3,4}", r"\brx\s?\d{3,4}", r"\bradeon\b", r"\bgeforce\b", r"\bgpu\b", r"\bplaca de v[ií]deo\b"]),
    ("motherboard", [r"\bb[4567]50m?\b", r"\bb[67]60m?\b", r"\bx[56]70e?\b", r"\bz[4567]90\b", r"\ba[356]20m?\b", r"\bab[35]20m?\b", r"\bh[456]10m?\b", r"\bmotherboard\b", r"\bmobo\b", r"\bplaca[- ]m[aã]e\b"]),
    ("cpu", [r"\bryzen\s?[3579]\s?\d{4}", r"\bi[3579][-\s]?\d{4,5}[kf]?\b", r"\bprocessador\b", r"\b5600x?\b", r"\b5700x\b", r"\b5800x3d\b", r"\b7800x3d\b", r"\b12400f?\b", r"\b13600k\b"]),
    ("ram", [r"\bddr[45]\b", r"\bvengeance\b", r"\bfury beast\b", r"\btrident\s?z\b", r"\bmem[oó]ria ram\b"]),
    ("psu", [r"\b\d{3,4}w\b.*\b(80\s?plus|gold|bronze|psu|fonte)\b", r"\brm\d{3}x?\b", r"\ba650bn\b", r"\bcore reactor\b"]),
]

GENERATION_RULES = [
    ("RTX 40-Series (Ada)", [r"\brtx\s?40[56789]0\b"]),
    ("RTX 30-Series (Ampere)", [r"\brtx\s?30[56789]0\b"]),
    ("RTX 20-Series (Turing)", [r"\brtx\s?20[678]0\b"]),
    ("GTX 16-Series (Turing)", [r"\bgtx\s?16[56]0\b"]),
    ("RX 7000-Series (RDNA 3)", [r"\brx\s?7[6789]00\b"]),
    ("RX 6000-Series (RDNA 2)", [r"\brx\s?6[456789]00\b"]),
    ("RX 5000-Series (RDNA 1)", [r"\brx\s?5[567]00\b"]),
    ("RX 500-Series (Polaris)", [r"\brx\s?5[789]0\b"]),
    ("Socket AM5", [r"\bam5\b", r"\bb650", r"\bx670", r"\bryzen\s?[579]\s?[789]\d{3}"]),
    ("Socket AM4", [r"\bam4\b", r"\bb450", r"\bb550", r"\bx570", r"\ba320", r"\ba520", r"\bryzen\s?[3579]\s?[345]\d{3}"]),
    ("Socket LGA1700", [r"\blga\s?1700\b", r"\bb660", r"\bb760", r"\bz690", r"\bz790", r"\bi[3579][-\s]?1[234]\d{3}"]),
]


def infer_hierarchy_from_text(
    title: str, body: str = "", catalog_targets: Optional[List[Dict[str, Any]]] = None
) -> Dict[str, Any]:
    """
    Attempts to match a post against known SKU targets in catalog.json first.
    If no exact SKU matches, falls back to coarse L1 (Category) -> L2 (Brand) -> L3 (Generation) heuristics.
    """
    combined = f"{title} {body}".lower()

    # 1. Try matching against seed catalog targets first
    if catalog_targets:
        for target in catalog_targets:
            for q in target.get("queries", []):
                if q.lower() in combined:
                    return {
                        "matched_sku_id": target["sku_id"],
                        "L1_category": target["L1_category"],
                        "L2_brand": target["L2_brand"],
                        "L3_generation": target["L3_generation"],
                        "L4_tier": target["L4_tier"],
                        "L5_model": target["L5_model"],
                        "detection_mode": target.get("detection_mode", "visual_hierarchy_plus_ocr"),
                    }

    # 2. Coarse fallback matching (L1 -> L2 -> L3)
    l1_cat = "other"
    for cat, patterns in CATEGORY_RULES:
        if any(re.search(p, combined) for p in patterns):
            l1_cat = cat
            break

    l2_brand = "Unknown"
    for brand, patterns in BRAND_PATTERNS.items():
        if any(re.search(p, combined) for p in patterns):
            l2_brand = brand
            break

    l3_gen = "Unknown"
    for gen, patterns in GENERATION_RULES:
        if any(re.search(p, combined) for p in patterns):
            l3_gen = gen
            break

    return {
        "matched_sku_id": None,
        "L1_category": l1_cat,
        "L2_brand": l2_brand,
        "L3_generation": l3_gen,
        "L4_tier": "Unknown",
        "L5_model": "Unknown",
        "detection_mode": "ocr_label_only" if l1_cat in ("ram", "psu") else "visual_hierarchy_plus_ocr",
    }


# ==========================================
# 3. Image Quality Gate, pHash & EXIF Strip
# ==========================================
def validate_and_normalize_image(
    raw_bytes: bytes,
    dest_path: Path,
    min_dimension: int = 300,
    min_blur_variance: float = 65.0,
    max_side: int = 0,
    webp_quality: int = 92,
) -> Tuple[bool, str, Dict[str, Any]]:
    """
    Validates raw image bytes and normalizes for dataset storage:
      - Auto-rotates smartphone photos using EXIF orientation before stripping EXIF
      - Checks minimum resolution (>= 300x300px)
      - Checks Laplacian blur variance (STY017-RN02)
      - Computes SHA-256 and 64-bit Perceptual Hash (pHash)
      - Strips all EXIF/GPS metadata (STY016-RN02)
      - Preserves full native resolution on disk by default (max_side=0) and saves as high-quality WebP (quality=92)
    """
    sha256_hash = hashlib.sha256(raw_bytes).hexdigest()

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            if getattr(img, "is_animated", False):
                return False, "animated_gif", {"sha256": sha256_hash}

            # Apply EXIF orientation transpose before stripping EXIF metadata
            img = ImageOps.exif_transpose(img) or img
            rgb_img = img.convert("RGB")
            width, height = rgb_img.size

            if width < min_dimension or height < min_dimension:
                return False, f"too_small_{width}x{height}", {"sha256": sha256_hash, "width": width, "height": height}

            aspect = max(width, height) / max(1, min(width, height))
            if aspect > 3.5:
                return False, f"extreme_aspect_{aspect:.1f}", {"sha256": sha256_hash}

            gray_np = cv2.cvtColor(np.array(rgb_img), cv2.COLOR_RGB2GRAY)
            blur_score = float(cv2.Laplacian(gray_np, cv2.CV_64F).var())
            if blur_score < min_blur_variance:
                return (
                    False,
                    f"too_blurry_{blur_score:.1f}",
                    {"sha256": sha256_hash, "blur_score": blur_score},
                )

            phash_hex = str(imagehash.phash(rgb_img))

            if max_side and max_side > 0 and max(width, height) > max_side:
                rgb_img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
                width, height = rgb_img.size

            dest_path.parent.mkdir(parents=True, exist_ok=True)
            out_buf = io.BytesIO()
            rgb_img.save(out_buf, format="WEBP", quality=webp_quality, method=4)
            webp_bytes = out_buf.getvalue()

            with open(dest_path, "wb") as f:
                f.write(webp_bytes)

            return (
                True,
                "ok",
                {
                    "sha256": sha256_hash,
                    "phash": phash_hex,
                    "width": width,
                    "height": height,
                    "blur_score": round(blur_score, 2),
                    "file_size_bytes": len(webp_bytes),
                },
            )
    except Exception as exc:
        return False, f"decode_error: {exc}", {"sha256": sha256_hash}
