"""
Steely Hardware OCR Domain Autocorrect & Vocabulary Engine
Fixes common optical character recognition errors (e.g. KINOSTO -> KINGSTON, DDRS -> DDR5, ASU -> ASUS)
using high-speed Jaro-Winkler prefix-weighted phonetic and structural distance.
"""

import re
from typing import List, Tuple, Optional
from rapidfuzz.distance import JaroWinkler

HARDWARE_DOMAIN_VOCABULARY = [
    # RAM Brands & Lines
    "KINGSTON", "FURY", "BEAST", "RENEGADE", "HYPERX", "IMPACT",
    "CORSAIR", "VENGEANCE", "DOMINATOR", "PLATINUM", "LPX", "RGB",
    "G.SKILL", "GSKILL", "TRIDENT", "RIPJAWS", "FLARE", "AEGIS", "Z5", "NEO",
    "CRUCIAL", "BALLISTIX", "MICRON", "PRO",
    "ADATA", "XPG", "LANCER", "GAMMIX", "SPECTRIX", "HUNTER",
    "TEAMGROUP", "TEAM", "T-FORCE", "DELTA", "VULCAN", "NIGHT", "HAWK",
    "PATRIOT", "VIPER", "STEEL", "VENOM", "ELITE",
    "SAMSUNG", "SK HYNIX", "HYNIX", "JUHOR", "ASGARD", "GLOWAY", "KLLISRE", "WALRAM",

    # GPU / Board Brands & Series
    "ASUS", "ROG", "STRIX", "TUF", "DUAL", "PRIME", "PROART", "PHOENIX",
    "MSI", "VENTUS", "GAMING", "TRIO", "SUPRIM", "MECH", "SHADOW", "TOMAHAWK", "MORTAR", "PRO",
    "GIGABYTE", "AORUS", "MASTER", "ELITE", "EAGLE", "GAMING", "WINDFORCE", "VISION", "AERO",
    "PNY", "VERTO", "UPRISING", "XLR8", "REVEL",
    "ZOTAC", "TWIN", "EDGE", "TRINITY", "AMP", "HOLO", "SPIDER-MAN",
    "GALAX", "KFA2", "1-CLICK", "EX", "SG", "HOF", "BOOMSTAR",
    "SAPPHIRE", "PULSE", "NITRO", "PURE", "TOXIC",
    "XFX", "SPEEDSTER", "MERC", "QICK", "SWFT", "THICC", "RAW",
    "POWERCOLOR", "HELLHOUND", "RED", "DEVIL", "FIGHTER",
    "ASROCK", "CHALLENGER", "STEEL", "LEGEND", "PHANTOM", "TAICHI", "PRO4", "RIPTIDE",
    "PALIT", "GAINWARD", "INNO3D", "COLORFUL", "IGAME", "MAXSUN", "SOYO",

    # Generations, Formats & Sockets
    "DDR3", "DDR4", "DDR5", "UDIMM", "SODIMM", "ECC",
    "GEFORCE", "RTX", "GTX", "RADEON", "RX", "RDNA", "AMPERE", "ADA", "TURING", "PASCAL",
    "3060", "3060TI", "3070", "3070TI", "3080", "3080TI", "3090",
    "4060", "4060TI", "4070", "4070TI", "4080", "4090",
    "6600", "6600XT", "6650XT", "6700XT", "6750XT", "6800XT", "6900XT",
    "7600", "7600XT", "7700XT", "7800XT", "7900GRE", "7900XT", "7900XTX",
    "580", "570", "590", "1650", "1660", "1660S", "1660TI", "2060", "2070", "2080",
    "RYZEN", "INTEL", "CORE", "AM4", "AM5", "AM3", "FM2",
    "LGA1700", "LGA1200", "LGA1151", "LGA1150", "LGA1155", "LGA1156", "LGA1366", "LGA1851", "LGA2011", "LGA775",
    "ATHLON", "THREADRIPPER", "PHENOM", "PENTIUM", "XEON", "ULTRA",
    "5600X", "5700X3D", "5800X3D", "7800X3D", "9800X3D", "5600G", "4600G", "3600", "5500", "5600",
    "10100F", "10400F", "12400F", "13400F", "14400F", "13600K", "14600K", "13700K", "14700K", "13900K", "14900K",
    "Q6600", "Q8400", "Q9400", "Q9550", "Q9650", "E7500", "E8400", "E8500",
    "FX-6300", "FX-8350", "FX-8320", "FX-4300",

    # CPU Cooler Brands & Series
    "DEEPCOOL", "COOLER", "MASTER", "COOLERMASTER", "NOCTUA", "THERMALRIGHT",
    "THERMALTAKE", "BEQUIET", "ARCTIC", "VALKYRIE", "SCYTHE", "ID-COOLING",
    "RISE", "MODE", "PICHAU", "MANCER", "AIGO", "DARKFLASH", "MONTECH",
    "AK400", "AG400", "AK620", "AG620", "AK500", "GAMMAXX", "LE500", "LE520", "LS520", "LS720", "LT520", "LT720",
    "HYPER", "212", "MASTERLIQUID", "HALO", "ILLUSION", "SICKLEFLOW", "MASTERAIR",
    "PEERLESS", "ASSASSIN", "PHANTOM", "SPIRIT", "BURST", "FROST", "COMMANDER",
    "NH-D15", "NH-U12S", "NH-L9I", "NH-L9A", "CHROMAX",
    "WRAITH", "STEALTH", "SPIRE", "PRISM", "MAX",
    "LAMINAR", "RM1", "RH1", "RS1", "E97379", "K69237",
    "FREEZER", "ESPORTS", "DUO", "LIQUID",

    # PSU Brands, Efficiencies & Series
    "PLUS", "BRONZE", "GOLD", "PLATINUM", "TITANIUM", "WHITE",
    "SEASONIC", "EVGA", "GAMEMAX", "REDRAGON", "SUPERNOVA",
    "PYLON", "CORE", "REACTOR", "NIDUS", "THUNDER", "DANTALION",
    "MAG", "MPG", "A550BN", "A650BN", "A750GL", "A850GL", "A1000G",
    "CX550", "CX650", "CX750", "RM650", "RM750", "RM850", "RM1000",
    "CV550", "CV650", "TX650", "SF750", "FOCUS",
]

# Words commonly printed on PCB labels that must NEVER be autocorrected to brands
PCB_STOPWORDS = {
    "ASSY", "MADE", "TAIWAN", "CHINA", "KOREA", "MALAYSIA", "VIETNAM", "JAPAN",
    "VOID", "WARRANTY", "REMOVED", "SEAL", "MODEL", "REV", "VER", "PCB", "CAN", "ICES",
    "ROHS", "CE", "FCC", "SERIAL", "SN", "PN", "INPUT", "OUTPUT", "VOLT", "WATT",
    "RATED", "TESTED", "COMPLIANT", "PATENT", "ASSEMBLY", "COMPONENT", "ORIGIN",
}

def decode_hardware_part_number(text: str) -> dict:
    """Extracts known manufacturer part number patterns from raw/corrected OCR text."""
    import re
    upper = text.upper()
    
    SPEED_CODES = {
        "21": 2133, "24": 2400, "26": 2666, "29": 2933, "30": 3000, "32": 3200, "36": 3600,
        "40": 4000, "48": 4800, "52": 5200, "56": 5600, "60": 6000, "64": 6400, "72": 7200
    }

    # 1. Kingston ValueRAM: e.g. KVR26N19S6/4, KVR32N22S8/8, KVR24N17S8/4
    m_kvr = re.findall(r"\b(KVR(\d{2})[A-Z](\d{2})[A-Z\d]*/(\d+))\b", upper)
    if m_kvr:
        full_pn, speed_code, cl_code, cap_gb = m_kvr[0]
        speed_mhz = SPEED_CODES.get(speed_code, int(speed_code) * 100)
        ddr_gen = "DDR5" if speed_mhz >= 4800 else "DDR4" if speed_mhz >= 2133 else "DDR3"
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "KINGSTON",
            "series": "ValueRAM",
            "capacity": f"{cap_gb} GB",
            "generation": ddr_gen,
            "speed": f"{speed_mhz} MHz",
            "latency": f"CL{cl_code}",
            "full_pn": full_pn,
            "product_name": f"Kingston ValueRAM {cap_gb} GB {ddr_gen}-{speed_mhz}",
        }

    # 2. Kingston FURY / HyperX: e.g. KF432C16BB/8, KF560C36BBEK2/32, HX424C15FB/8, HX316C10F/8
    m_kf = re.findall(r"\b(KF([45])(\d{2})[A-Z\d]+/(\d+))\b", upper)
    if m_kf:
        full_pn, ddr_gen, speed_code, cap_gb = m_kf[0]
        speed_mhz = SPEED_CODES.get(speed_code, int(speed_code) * 100)
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "KINGSTON",
            "series": "FURY",
            "capacity": f"{cap_gb} GB",
            "generation": f"DDR{ddr_gen}",
            "speed": f"{speed_mhz} MHz",
            "full_pn": full_pn,
            "product_name": f"Kingston FURY Beast {cap_gb} GB DDR{ddr_gen}-{speed_mhz}",
        }

    m_hx = re.findall(r"\b(HX([34])(\d{2})[A-Z\d]+/(\d+))\b", upper)
    if m_hx:
        full_pn, ddr_gen, speed_code, cap_gb = m_hx[0]
        speed_mhz = SPEED_CODES.get(speed_code, int(speed_code) * 100)
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "KINGSTON",
            "series": "HyperX Fury",
            "capacity": f"{cap_gb} GB",
            "generation": f"DDR{ddr_gen}",
            "speed": f"{speed_mhz} MHz",
            "full_pn": full_pn,
            "product_name": f"Kingston HyperX Fury {cap_gb} GB DDR{ddr_gen}-{speed_mhz}",
        }

    # 3. Corsair Vengeance / Dominator: e.g. CMK16GX4M2B3200C16, CMT32GX5M2B6000C30
    m_cmk = re.findall(r"\b(CM[KTW]\d+GX([45])M\d+[A-Z](\d{4})C\d+)\b", upper)
    if m_cmk:
        full_pn, ddr_gen, speed_mhz = m_cmk[0]
        series = "Dominator Platinum" if full_pn.startswith("CMT") else "Vengeance LPX"
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "CORSAIR",
            "series": series,
            "generation": f"DDR{ddr_gen}",
            "speed": f"{speed_mhz} MHz",
            "full_pn": full_pn,
            "product_name": f"Corsair {series} DDR{ddr_gen}-{speed_mhz}",
        }

    # 4. G.Skill Trident / Ripjaws: e.g. F4-3200C16D-16GIS or F5-6000J3038F16GX2
    m_gskill = re.findall(r"\b(F([45])-(\d{4})[A-Z\d-]+)\b", upper)
    if m_gskill:
        full_pn, ddr_gen, speed_mhz = m_gskill[0]
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "G.SKILL",
            "series": "Ripjaws/Trident",
            "generation": f"DDR{ddr_gen}",
            "speed": f"{speed_mhz} MHz",
            "full_pn": full_pn,
            "product_name": f"G.Skill DDR{ddr_gen}-{speed_mhz}",
        }

    # 5. XPG / ADATA: e.g. AX4U32008G16A-ST50, AX5U6000C3016G-CLARWH
    m_xpg = re.findall(r"\b(AX([45])U(\d{4})[A-Z\d-]+)\b", upper)
    if m_xpg:
        full_pn, ddr_gen, speed_mhz = m_xpg[0]
        series = "Spectrix D50" if "ST50" in full_pn else "Lancer" if ddr_gen == "5" else "Spectrix"
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "XPG",
            "series": series,
            "generation": f"DDR{ddr_gen}",
            "speed": f"{speed_mhz} MHz",
            "full_pn": full_pn,
            "product_name": f"XPG {series} DDR{ddr_gen}-{speed_mhz}",
        }

    # 6. TeamGroup T-Force: e.g. TF3D416G3200HC16CDC01, FF3D532G6000HC30DC01
    m_team = re.findall(r"\b([TF][FL]3D([45])\d+G(\d{4})[A-Z\d]+)\b", upper)
    if m_team:
        full_pn, ddr_gen, speed_mhz = m_team[0]
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "TEAMGROUP",
            "series": "T-Force Delta RGB",
            "generation": f"DDR{ddr_gen}",
            "speed": f"{speed_mhz} MHz",
            "full_pn": full_pn,
            "product_name": f"TeamGroup T-Force Delta RGB DDR{ddr_gen}-{speed_mhz}",
        }

    # 7. Crucial: e.g. CT8G4DFRA32A, CP16G56C46U5
    m_crucial = re.findall(r"\b(CT(\d+)G([45])DF[A-Z\d]+)\b", upper)
    if m_crucial:
        full_pn, cap_gb, ddr_gen = m_crucial[0]
        return {
            "is_part_number": True,
            "category": "ram",
            "brand": "CRUCIAL",
            "series": "Classic Bare PCB",
            "capacity": f"{cap_gb} GB",
            "generation": f"DDR{ddr_gen}",
            "full_pn": full_pn,
            "product_name": f"Crucial {cap_gb} GB DDR{ddr_gen}",
        }

    # 6. GPU Model Strings (RTX, GTX, GT, RX, Arc)
    m_rtx = re.findall(r"\b((?:RTX|GTX)\s*(\d{3,4})(?:\s*(TI\s*SUPER|TI|SUPER))?)\b", upper)
    if m_rtx:
        raw_model, num, suffix = m_rtx[0]
        prefix = "RTX" if "RTX" in raw_model else "GTX"
        chipset = f"{prefix} {num} {suffix}".strip()
        chipset = re.sub(r"\s+", " ", chipset)
        return {
            "is_part_number": True,
            "category": "gpu",
            "chipset": chipset,
            "product_name": f"GeForce {chipset}",
        }

    m_rx = re.findall(r"\b(RX\s*(\d{3,4})(?:\s*(XTX|XT|GRE))?)\b", upper)
    if m_rx:
        raw_model, num, suffix = m_rx[0]
        chipset = f"RX {num} {suffix}".strip()
        chipset = re.sub(r"\s+", " ", chipset)
        return {
            "is_part_number": True,
            "category": "gpu",
            "chipset": chipset,
            "product_name": f"Radeon {chipset}",
        }

    m_gt = re.findall(r"\b(GT\s*(1030|730|710|610))\b", upper)
    if m_gt:
        _, num = m_gt[0]
        chipset = f"GT {num}"
        return {
            "is_part_number": True,
            "category": "gpu",
            "chipset": chipset,
            "product_name": f"GeForce {chipset}",
        }

    m_arc = re.findall(r"\b(ARC\s*(A\d{3}))\b", upper)
    if m_arc:
        _, model_num = m_arc[0]
        chipset = f"Arc {model_num}"
        return {
            "is_part_number": True,
            "category": "gpu",
            "brand": "Intel",
            "chipset": chipset,
            "product_name": f"Intel {chipset}",
        }

    # 7. AMD OPN Part Numbers printed on CPU IHS
    AMD_OPN_MAP = {
        "100-000000065": ("Ryzen 5 5600X", "Socket AM4", "Ryzen 5", "Vermeer"),
        "100-000000926": ("Ryzen 5 5600", "Socket AM4", "Ryzen 5", "Vermeer"),
        "100-000000031": ("Ryzen 5 3600", "Socket AM4", "Ryzen 5", "Matisse"),
        "100-000000457": ("Ryzen 5 5500", "Socket AM4", "Ryzen 5", "Cezanne"),
        "100-000000263": ("Ryzen 5 5600G", "Socket AM4", "Ryzen 5", "Cezanne"),
        "100-000000147": ("Ryzen 5 4600G", "Socket AM4", "Ryzen 5", "Renoir"),
        "100-000001503": ("Ryzen 7 5700X3D", "Socket AM4", "Ryzen 7", "Vermeer X3D"),
        "100-000000910": ("Ryzen 7 7800X3D", "Socket AM5", "Ryzen 7", "Raphael X3D"),
        "100-000001084": ("Ryzen 7 9800X3D", "Socket AM5", "Ryzen 7", "Granite Ridge X3D"),
        "100-000000050": ("Ryzen 7 5800X", "Socket AM4", "Ryzen 7", "Vermeer"),
        "100-000000059": ("Ryzen 9 5900X", "Socket AM4", "Ryzen 9", "Vermeer"),
        "100-000000051": ("Ryzen 9 5950X", "Socket AM4", "Ryzen 9", "Vermeer"),
        "100-000000593": ("Ryzen 7 7700X", "Socket AM5", "Ryzen 7", "Raphael"),
        "100-000000591": ("Ryzen 9 7900X", "Socket AM5", "Ryzen 9", "Raphael"),
        "100-000000589": ("Ryzen 9 7950X", "Socket AM5", "Ryzen 9", "Raphael"),
        "100-000000592": ("Ryzen 5 7600X", "Socket AM5", "Ryzen 5", "Raphael"),
        "100-000001015": ("Ryzen 5 7600", "Socket AM5", "Ryzen 5", "Raphael"),
        "100-000000023": ("Ryzen 7 3700X", "Socket AM4", "Ryzen 7", "Matisse"),
        "100-000000003": ("Ryzen 5 3400G", "Socket AM4", "Ryzen 5", "Picasso"),
    }
    m_opn = re.findall(r"\b(100-00000\d{4}|100-\d{9})\b", upper)
    if m_opn:
        opn_code = m_opn[0]
        if opn_code in AMD_OPN_MAP:
            name, sock, tier, fam = AMD_OPN_MAP[opn_code]
            return {
                "is_part_number": True,
                "category": "cpu",
                "brand": "AMD",
                "chipset": name,
                "socket": sock,
                "tier": tier,
                "family": fam,
                "full_pn": opn_code,
                "product_name": f"AMD {name}",
            }
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "full_pn": opn_code,
            "product_name": f"AMD Ryzen Processor (OPN {opn_code})",
        }

    # 8. AMD Ryzen / Athlon / Threadripper / Phenom / FX / APU CPUs
    m_ryzen = re.findall(r"\bRYZEN\s*([3579])\s*(\d{4}(?:X3D|XT|GT|G|X)?)\b", upper)
    if m_ryzen:
        tier_num, sku_code = m_ryzen[0]
        num_val = int(re.match(r"\d+", sku_code).group(0))
        sock = "Socket AM5" if num_val >= 7000 else "Socket AM4"
        chipset = f"Ryzen {tier_num} {sku_code}"
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "chipset": chipset,
            "socket": sock,
            "product_name": f"AMD {chipset}",
        }

    # Bare 4-digit Ryzen numbers when "RYZEN" or "AMD" or "DIFFUSED" is present
    if any(k in upper for k in ["RYZEN", "AMD", "DIFFUSED"]):
        m_bare_ryzen = re.findall(r"\b(?:([3579])\s+)?([1-9]\d{3}(?:X3D|XT|GT|G|X))\b", upper)
        if m_bare_ryzen:
            t_num, s_code = m_bare_ryzen[0]
            num_val = int(re.match(r"\d+", s_code).group(0))
            sock = "Socket AM5" if num_val >= 7000 else "Socket AM4"
            chipset = f"Ryzen {t_num} {s_code}" if t_num else f"Ryzen {s_code}"
            return {
                "is_part_number": True,
                "category": "cpu",
                "brand": "AMD",
                "chipset": chipset,
                "socket": sock,
                "product_name": f"AMD {chipset}",
            }

    m_ath = re.findall(r"\bATHLON\s*(?:PRO\s*)?(3000G|200GE|220GE|240GE|300GE|\d{3,4}[A-Z]*)\b", upper)
    if m_ath:
        sku = m_ath[0]
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "chipset": f"Athlon {sku}",
            "socket": "Socket AM4",
            "product_name": f"AMD Athlon {sku}",
        }

    m_tr = re.findall(r"\bTHREADRIPPER\s*(?:PRO\s*)?(\d{4}[A-Z]*)\b", upper)
    if m_tr:
        sku = m_tr[0]
        num_val = int(re.match(r"\d+", sku).group(0))
        sock = "Socket sTR5" if num_val >= 7000 else "Socket sTRX4" if num_val >= 3000 else "Socket sTR4"
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "chipset": f"Ryzen Threadripper {sku}",
            "socket": sock,
            "product_name": f"AMD Ryzen Threadripper {sku}",
        }

    m_phenom = re.findall(r"\bPHENOM(?:\s*II)?(?:\s*X[246])?\s*(\d{3,4}T?)\b", upper)
    if m_phenom:
        sku = m_phenom[0]
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "chipset": f"Phenom II {sku}",
            "socket": "Socket AM3",
            "product_name": f"AMD Phenom II {sku}",
        }

    m_fx = re.findall(r"\bFX[- ]?(4300|6300|8320|8350|8300|9590|\d{4})\b", upper)
    if m_fx:
        sku = m_fx[0]
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "chipset": f"FX-{sku}",
            "socket": "Socket AM3+",
            "product_name": f"AMD FX-{sku}",
        }

    m_apu = re.findall(r"\b(A[468]|A10)[- ]?(\d{4}[A-Z]*)\b", upper)
    if m_apu:
        ser, sku = m_apu[0]
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "AMD",
            "chipset": f"{ser}-{sku}",
            "socket": "Socket FM2+",
            "product_name": f"AMD {ser}-{sku}",
        }

    # 9. Intel Core / Core Ultra / Xeon / Core 2 CPUs
    m_ultra = re.findall(r"\b(?:CORE\s+ULTRA|ULTRA)\s*([579])\s*(\d{3}[A-Z]*)\b", upper)
    if m_ultra:
        t_num, sku_code = m_ultra[0]
        chipset = f"Core Ultra {t_num} {sku_code}"
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "Intel",
            "chipset": chipset,
            "socket": "LGA 1851",
            "product_name": f"Intel {chipset}",
        }

    m_intel_cpu = re.findall(r"\b(?:CORE\s*)?I([3579])[- ](\d{3,5}[A-Z]*)\b", upper)
    if m_intel_cpu:
        tier_num, sku_code = m_intel_cpu[0]
        num_str = re.match(r"\d+", sku_code).group(0)
        num = int(num_str)
        if len(num_str) == 3:
            sock = "LGA 1366" if num >= 900 else "LGA 1156"
        elif num >= 12000:
            sock = "LGA 1700"
        elif num >= 10000:
            sock = "LGA 1200"
        elif num >= 6000:
            sock = "LGA 1151"
        elif num >= 4000:
            sock = "LGA 1150"
        elif num >= 2000:
            sock = "LGA 1155"
        else:
            sock = "LGA 1155"
        chipset = f"Core i{tier_num}-{sku_code}"
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "Intel",
            "chipset": chipset,
            "socket": sock,
            "product_name": f"Intel {chipset}",
        }

    m_c2 = re.findall(r"\b(Q6600|Q8400|Q9400|Q9550|Q9650|E7500|E8400|E8500|Q\d{4}|E\d{4})\b", upper)
    if m_c2:
        sku = m_c2[0]
        c2_name = f"Core 2 Quad {sku}" if sku.startswith("Q") else f"Core 2 Duo {sku}"
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "Intel",
            "chipset": c2_name,
            "socket": "LGA 775",
            "product_name": f"Intel {c2_name}",
        }

    m_xeon = re.findall(r"\b(E5[- ]26\d{2}\s*(?:V[1-4])?)\b", upper)
    if m_xeon:
        sku = m_xeon[0]
        sock = "LGA 2011-v3" if ("V3" in sku or "V4" in sku) else "LGA 2011"
        return {
            "is_part_number": True,
            "category": "cpu",
            "brand": "Intel",
            "chipset": f"Xeon {sku}",
            "socket": sock,
            "product_name": f"Intel Xeon {sku}",
        }

    # 10. CPU Cooler Brands & Series
    # AMD Wraith Coolers
    m_wr = re.findall(r"\bWRAITH(?:\s*(STEALTH|PRISM|SPIRE|MAX))?\b", upper)
    if m_wr:
        sub = m_wr[0]
        model = f"Wraith {sub}".strip() if sub else "Wraith Stealth"
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "AMD",
            "series": model,
            "cooler_type": "AMD Wraith Stock Air Cooler",
            "product_name": f"AMD {model} Stock Cooler",
        }

    # Intel Laminar / Stock Push-Pin Coolers
    m_lam = re.findall(r"\b(LAMINAR(?:\s*(RM1|RH1|RS1))?|E97379(?:\-\d{3})?|K69237(?:\-\d{3})?)\b", upper)
    if m_lam:
        model = m_lam[0][0]
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "Intel",
            "series": model,
            "cooler_type": "Intel Stock Push-Pin Air Cooler (Laminar / E97379)",
            "product_name": f"Intel {model} Stock Cooler",
        }

    # DeepCool
    m_dc = re.findall(r"\b(AK400|AG400|AK620|AG620|AK500|GAMMAXX(?:\s*400)?|LE500|LE520|LS520|LS720|LT520|LT720)\b", upper)
    if m_dc:
        dc_model = m_dc[0]
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "DeepCool",
            "series": dc_model,
            "cooler_type": "Universal Aftermarket Tower / AIO Cooler",
            "product_name": f"DeepCool {dc_model}",
        }

    # Cooler Master
    m_cm = re.findall(r"\b(HYPER\s*212(?:\s*(?:HALO|SPECTRUM|RGB|BLACK|EVO))?|MASTERLIQUID(?:\s*(?:ML\d{3}|\d{3}|LITE|CORE))?)\b", upper)
    if m_cm:
        cm_model = m_cm[0]
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "Cooler Master",
            "series": cm_model,
            "cooler_type": "Universal Aftermarket Tower / AIO Cooler",
            "product_name": f"Cooler Master {cm_model}",
        }

    # Thermalright
    m_tr_c = re.findall(r"\b(PEERLESS\s*ASSASSIN(?:\s*120(?:\s*SE)?)?|PHANTOM\s*SPIRIT(?:\s*120(?:\s*SE)?)?|ASSASSIN\s*X\s*120|BURST\s*ASSASSIN)\b", upper)
    if m_tr_c:
        tr_model = m_tr_c[0]
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "Thermalright",
            "series": tr_model,
            "cooler_type": "Universal Aftermarket Tower / AIO Cooler",
            "product_name": f"Thermalright {tr_model}",
        }

    # Noctua
    m_noc = re.findall(r"\b(NH[- ]D15[A-Z]?|NH[- ]U12S[A-Z]?|NH[- ]L9[IA][A-Z]?)\b", upper)
    if m_noc:
        noc_model = m_noc[0]
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "Noctua",
            "series": noc_model,
            "cooler_type": "Universal Aftermarket Tower / AIO Cooler",
            "product_name": f"Noctua {noc_model}",
        }

    # 8. Motherboard Chipset & Exact Model Strings (B550M, B450M, A520M, B650M, X570, Z690, Z790, B760M, X99, H610, etc.)
    m_mobo_full = re.findall(
        r"\b(PRIME\s+[ABXZH]\d{3}[M]?(?:-[A-Z0-9]+)?|TUF\s+(?:GAMING\s+)?[ABXZH]\d{3}[M]?(?:-[A-Z0-9]+)?|"
        r"ROG\s+STRIX\s+[ABXZH]\d{3}[M]?[- ]?[A-Z0-9]*|[ABXZH]\d{3}[M]?\s+(?:AORUS\s+ELITE|DS3H|GAMING\s+X|STEEL\s+LEGEND|PRO\s+RS|PRO4|MORTAR|TOMAHAWK|PRO-VDH))\b",
        upper
    )
    if m_mobo_full:
        model_str = m_mobo_full[0]
        m_ch = re.findall(r"\b([ABXZH]\d{3}[M]?)\b", model_str)
        chip = m_ch[0] if m_ch else model_str
        b_mobo = (
            "ASUS" if any(k in model_str for k in ["PRIME", "TUF", "STRIX"])
            else "GIGABYTE" if any(k in model_str for k in ["AORUS", "DS3H", "GAMING X"])
            else "ASROCK" if any(k in model_str for k in ["STEEL LEGEND", "PRO RS", "PRO4"])
            else "MSI" if any(k in model_str for k in ["MORTAR", "TOMAHAWK", "PRO-VDH"])
            else None
        )
        return {
            "is_part_number": True,
            "category": "motherboard",
            "brand": b_mobo,
            "chipset": chip,
            "series": model_str,
            "product_name": f"{b_mobo + ' ' if b_mobo else ''}{model_str}",
        }

    m_mobo = re.findall(
        r"\b((?:A320|B350|X370|B450|X470|A520|B550|X570|A620|B650|X670|B840|B850|X870|X870E|"
        r"G41|H55|H61|H81|B85|H87|Z87|Z97|H110|B150|B250|Z170|Z270|H310|B360|B365|Z370|Z390|"
        r"H410|B460|Z490|H510|B560|Z590|H610|B660|Z690|B760|Z790|B860|Z890|X79|X99|X299)[M]?)\b",
        upper
    )
    if m_mobo:
        chip = m_mobo[0]
        return {
            "is_part_number": True,
            "category": "motherboard",
            "chipset": chip,
            "product_name": f"Motherboard {chip}",
        }

    # 11. Storage (M.2 NVMe SSD, 2.5" SATA SSD, 3.5" Desktop HDD)
    m_nvme = re.findall(
        r"\b(SN850X|SN770|SN580|SN570|SN350|990\s*PRO|980\s*PRO|970\s*EVO(?:\s*PLUS)?|"
        r"S4LV003|S4LR020|S4LP052|SNV2S\S*|SNV3S\S*|SKC3000\S*|"
        r"NV2|NV3|NV1|KC3000|FURY\s+RENEGADE|P3\s+PLUS|T500|S70\s+BLADE|LEGEND\s+(?:800|850|960))\b",
        upper
    )
    if m_nvme:
        nv_model = m_nvme[0]
        if nv_model in ("S4LV003", "S4LR020", "S4LP052"):
            nv_model = "980 PRO"
        elif nv_model.startswith("SNV3S"):
            nv_model = "NV3"
        elif nv_model.startswith("SNV2S"):
            nv_model = "NV2"
        elif nv_model.startswith("SKC3000"):
            nv_model = "KC3000"
        nv_brand = (
            "Western Digital" if nv_model.startswith("SN")
            else "Samsung" if nv_model.startswith("9")
            else "Kingston" if nv_model in ("NV1", "NV2", "NV3", "KC3000") or "RENEGADE" in nv_model
            else "Crucial" if "P3" in nv_model or "T500" in nv_model
            else "ADATA"
        )
        m_sc = re.findall(r"\b(120|128|240|250|256|480|500|512|1000|2000)\s*GB\b|\b([124])\s*TB\b", upper)
        cap_s = f"{m_sc[0][0]}GB" if (m_sc and m_sc[0][0]) else (f"{m_sc[0][1]}TB" if (m_sc and m_sc[0][1]) else "")
        return {
            "is_part_number": True,
            "category": "storage",
            "brand": nv_brand,
            "series": nv_model,
            "storage_form_factor": "M.2 2280 NVMe SSD",
            "capacity": cap_s,
            "product_name": f"{nv_brand} {nv_model} {cap_s} M.2 NVMe SSD".strip(),
        }

    m_sata_hdd = re.findall(
        r"\b(SA400\S*|A400|BX500|MX500|870\s*EVO|860\s*EVO|WD\s*GREEN|WD\s*BLUE|"
        r"BURST\s*ELITE|PATRIOT\s*BURST|SU650|SU800|SSD\s*PLUS|"
        r"ST1000DM\d+|SI1000DM\d+|ST2000DM\d+|ST4000DM\d+|WD10EZEX|WD20EZAZ|BARRACUDA|IRONWOLF)\b",
        upper
    )
    if m_sata_hdd:
        st_model = m_sata_hdd[0]
        if st_model.startswith("SI1000DM"):
            st_model = st_model.replace("SI1000DM", "ST1000DM")
        is_hdd = any(k in st_model for k in ["ST1000", "ST2000", "ST4000", "WD10", "WD20", "BARRACUDA", "IRONWOLF"]) or "7200RPM" in upper or "5400RPM" in upper
        st_brand = (
            "Seagate" if any(k in st_model for k in ["ST1", "ST2", "ST4", "BARRACUDA", "IRONWOLF"])
            else "Western Digital" if "WD" in st_model
            else "Kingston" if "A400" in st_model
            else "Crucial" if any(k in st_model for k in ["BX500", "MX500"])
            else "ADATA" if any(k in st_model for k in ["SU650", "SU800"])
            else "SanDisk" if "SSD PLUS" in st_model
            else "Mancer" if "BURST" in st_model
            else "Samsung"
        )
        ff = "3.5-inch Desktop HDD" if is_hdd else "2.5-inch SATA III SSD"
        return {
            "is_part_number": True,
            "category": "storage",
            "brand": st_brand,
            "series": st_model,
            "storage_form_factor": ff,
            "product_name": f"{st_brand} {st_model} ({ff})",
        }

    # 12. Power Supply Units (PSU) Models & Serigraphies
    # Cooler Master MWE / Elite / V SFX PSUs: MPE-5501, MPE-6001, MPE-6501, MPE-7501, MWE 600, etc.
    m_cm_psu = re.findall(
        r"\b(MPE[- ]?(\d)001[-A-Z0-9]*|MPW[- ]?(\d)001[-A-Z0-9]*|MWE\s*(?:BRONZE|GOLD|WHITE)?\s*(?:V2\s*)?(\d{3}))\b",
        upper
    )
    if m_cm_psu:
        raw_cm, d_mpe, d_mpw, d_mwe = m_cm_psu[0]
        w_val = f"{d_mpe}00W" if d_mpe else (f"{d_mpw}00W" if d_mpw else (f"{d_mwe}W" if d_mwe else "600W"))
        is_gold = "GOLD" in upper or "MPE-7501-AFAAG" in upper
        return {
            "is_part_number": True,
            "category": "psu",
            "brand": "Cooler Master",
            "series": "MWE Gold V2" if is_gold else "MWE Bronze V2",
            "wattage": w_val,
            "efficiency": "80 Plus Gold" if is_gold else "80 Plus Bronze",
            "product_name": f"Cooler Master MWE {w_val} Power Supply",
        }

    # Corsair PSUs: CX, RM, RMe, RMx, CV, TX, SF series
    m_corsair_psu = re.findall(
        r"\b((?:CORSAIR\s+)?(CX\d{3}M?|RM\d{3}[A-Z]?|CV\d{3}|VS\d{3}|TX\d{3}M?|SF\d{3}|HX\d{3}|AX\d{3}))\b",
        upper
    )
    if m_corsair_psu:
        raw_model, base_model = m_corsair_psu[0]
        w_match = re.findall(r"\d{3,4}", base_model)
        w_val = f"{w_match[0]}W" if w_match else "650W"
        return {
            "is_part_number": True,
            "category": "psu",
            "brand": "Corsair",
            "series": base_model,
            "wattage": w_val,
            "efficiency": "80 Plus Gold" if base_model.startswith("RM") or base_model.startswith("SF") else "80 Plus Bronze",
            "product_name": f"Corsair {base_model} Power Supply",
        }

    # MSI MAG / MPG PSUs: A550BN, A650BN, A750GL, A850GL, A1000G
    m_msi_psu = re.findall(
        r"\b((?:MSI\s+)?(?:MAG\s+|MPG\s+)?(A\d{3,4}[A-Z]{2}))\b",
        upper
    )
    if m_msi_psu:
        raw_model, base_model = m_msi_psu[0]
        w_match = re.findall(r"\d{3,4}", base_model)
        w_val = f"{w_match[0]}W" if w_match else "650W"
        return {
            "is_part_number": True,
            "category": "psu",
            "brand": "MSI",
            "series": base_model,
            "wattage": w_val,
            "efficiency": "80 Plus Gold" if "GL" in base_model or "G" in base_model else "80 Plus Bronze",
            "product_name": f"MSI MAG {base_model} Power Supply",
        }

    # XPG PSUs: Pylon, Core Reactor
    m_xpg_psu = re.findall(
        r"\b((?:XPG\s+)?(CORE\s*REACTOR|PYLON)(?:\s*(?:II\s*)?(\d{3,4})[W]?)?)\b",
        upper
    )
    if m_xpg_psu:
        _, ser, w_cand = m_xpg_psu[0]
        w_val = f"{w_cand}W" if w_cand else "650W"
        return {
            "is_part_number": True,
            "category": "psu",
            "brand": "XPG",
            "series": f"XPG {ser}",
            "wattage": w_val,
            "efficiency": "80 Plus Gold" if "REACTOR" in ser else "80 Plus Bronze",
            "product_name": f"XPG {ser} {w_val} Power Supply",
        }

    # EVGA PSUs: 500 W1, 600 W1, 500 BR, 600 BR, SuperNOVA 650 GT / 750 G5 / 850 G6
    m_evga_psu = re.findall(
        r"\b((?:EVGA\s+)?(?:SUPERNOVA\s+)?(\d{3,4})\s*(W1|BR|GT|G[356]|GA|B[R5]|BQ|GM|P[26]))\b",
        upper
    )
    if m_evga_psu:
        _, w_cand, ser_code = m_evga_psu[0]
        return {
            "is_part_number": True,
            "category": "psu",
            "brand": "EVGA",
            "series": f"EVGA {ser_code}",
            "wattage": f"{w_cand}W",
            "efficiency": "80 Plus Gold" if ser_code.startswith("G") else "80 Plus Bronze" if ser_code.startswith("B") else "80 Plus White",
            "product_name": f"EVGA {w_cand} {ser_code} Power Supply",
        }

    # Seasonic PSUs: Focus GX/GM, S12III, B12, G12, Prime
    m_sea_psu = re.findall(
        r"\b((?:SEASONIC\s+)?(FOCUS\s*G[XM]-?\d{3,4}|S12III\s*\d{3,4}|B12\s*BC-?\d{3,4}|G12\s*GC-?\d{3,4}|PRIME\s*(?:TX|PX|GX)-?\d{3,4}))\b",
        upper
    )
    if m_sea_psu:
        raw_m, base_m = m_sea_psu[0]
        w_match = re.findall(r"\d{3,4}", base_m)
        w_val = f"{w_match[0]}W" if w_match else "650W"
        return {
            "is_part_number": True,
            "category": "psu",
            "brand": "Seasonic",
            "series": base_m,
            "wattage": w_val,
            "efficiency": "80 Plus Titanium" if "TX" in base_m else "80 Plus Platinum" if "PX" in base_m else "80 Plus Gold" if "GX" in base_m or "GC" in base_m else "80 Plus Bronze",
            "product_name": f"Seasonic {base_m} Power Supply",
        }

    # Arctic CPU Coolers
    m_arc_c = re.findall(r"\b(LIQUID\s*FREEZER(?:\s*(?:II|III))?(?:\s*\d{3})?|FREEZER\s*34(?:\s*E[- ]?SPORTS(?:\s*DUO)?)?)\b", upper)
    if m_arc_c:
        arc_model = m_arc_c[0]
        return {
            "is_part_number": True,
            "category": "cpu_cooler",
            "brand": "Arctic",
            "series": arc_model,
            "cooler_type": "Universal Liquid AIO" if "LIQUID" in arc_model else "Universal Air Cooler",
            "product_name": f"Arctic {arc_model}",
        }

    return {"is_part_number": False}


# Pre-Inference High-Res OCR Brand & Series Dictionary Map
SERIES_TO_BRAND_MAP = {
    "UPRISING": ("PNY", "gpu", "Uprising Dual Fan"),
    "VERTO": ("PNY", "gpu", "Verto"),
    "XLR8": ("PNY", "gpu", "XLR8 Gaming REVEL"),
    "REVEL": ("PNY", "gpu", "XLR8 Gaming REVEL"),
    "VENTUS": ("MSI", "gpu", "Ventus 2X"),
    "SUPRIM": ("MSI", "gpu", "Suprim X"),
    "MECH": ("MSI", "gpu", "Mech 2X"),
    "TOMAHAWK": ("MSI", "motherboard", "MAG Tomahawk"),
    "MORTAR": ("MSI", "motherboard", "MAG Mortar"),
    "PRO-VDH": ("MSI", "motherboard", "PRO-VDH WIFI"),
    "BAZOOKA": ("MSI", "motherboard", "MAG Bazooka"),
    "TORPEDO": ("MSI", "motherboard", "MAG Torpedo"),
    "GODLIKE": ("MSI", "motherboard", "MEG Godlike"),
    "STEEL LEGEND": ("ASROCK", "motherboard", "Steel Legend"),
    "PRO RS": ("ASROCK", "motherboard", "PRO RS"),
    "TAICHI": ("ASROCK", "motherboard", "Taichi"),
    "RIPTIDE": ("ASROCK", "motherboard", "PG Riptide"),
    "PHANTOM GAMING": ("ASROCK", None, "Phantom Gaming"),
    "STRIX": ("ASUS", None, "ROG Strix"),
    "TUF": ("ASUS", None, "TUF Gaming"),
    "PRIME": ("ASUS", None, "Prime"),
    "PROART": ("ASUS", None, "ProArt"),
    "CROSSHAIR": ("ASUS", "motherboard", "ROG Crosshair"),
    "MAXIMUS": ("ASUS", "motherboard", "ROG Maximus"),
    "DARK HERO": ("ASUS", "motherboard", "ROG Crosshair Dark Hero"),
    "WINDFORCE": ("GIGABYTE", "gpu", "Windforce"),
    "EAGLE": ("GIGABYTE", "gpu", "Eagle"),
    "AORUS": ("GIGABYTE", None, "AORUS Elite"),
    "GAMING X": ("GIGABYTE", None, "Gaming X"),
    "DS3H": ("GIGABYTE", "motherboard", "DS3H"),
    "PULSE": ("SAPPHIRE", "gpu", "Pulse"),
    "NITRO": ("SAPPHIRE", "gpu", "Nitro+"),
    "TOXIC": ("SAPPHIRE", "gpu", "Toxic"),
    "SPEEDSTER": ("XFX", "gpu", "Speedster"),
    "QICK": ("XFX", "gpu", "Speedster QICK"),
    "SWFT": ("XFX", "gpu", "Speedster SWFT"),
    "MERC": ("XFX", "gpu", "Speedster MERC"),
    "HELLHOUND": ("POWERCOLOR", "gpu", "Hellhound"),
    "FIGHTER": ("POWERCOLOR", "gpu", "Fighter"),
    "CHALLENGER": ("ASROCK", "gpu", "Challenger"),
    "STEEL LEGEND": ("ASROCK", None, "Steel Legend"),
    "PHANTOM": ("ASROCK", None, "Phantom Gaming"),
    "TAICHI": ("ASROCK", None, "Taichi"),
    "1-CLICK": ("GALAX", "gpu", "1-Click OC"),
    "HOF": ("GALAX", "gpu", "Hall of Fame"),
    "TWIN EDGE": ("ZOTAC", "gpu", "Twin Edge"),
    "TRINITY": ("ZOTAC", "gpu", "Trinity"),
    "IGAME": ("COLORFUL", "gpu", "iGame"),
    "TWIN X2": ("INNO3D", "gpu", "Twin X2"),
    "ICHILL": ("INNO3D", "gpu", "iChill"),
    "GHOST": ("GAINWARD", "gpu", "Ghost"),
    "FURY": ("KINGSTON", "ram", "FURY Beast"),
    "HYPERX": ("KINGSTON", "ram", "FURY"),
    "VALUERAM": ("KINGSTON", "ram", "ValueRAM"),
    "VENGEANCE": ("CORSAIR", "ram", "Vengeance"),
    "DOMINATOR": ("CORSAIR", "ram", "Dominator"),
    "TRIDENT": ("G.SKILL", "ram", "Trident Z"),
    "RIPJAWS": ("G.SKILL", "ram", "Ripjaws"),
    "BALLISTIX": ("CRUCIAL", "ram", "Ballistix"),
    "VIPER": ("PATRIOT", "ram", "Viper Steel"),
    "LANCER": ("ADATA", "ram", "XPG Lancer"),

    # CPU Coolers
    "WRAITH STEALTH": ("AMD", "cpu_cooler", "Wraith Stealth"),
    "WRAITH PRISM": ("AMD", "cpu_cooler", "Wraith Prism"),
    "WRAITH SPIRE": ("AMD", "cpu_cooler", "Wraith Spire"),
    "WRAITH": ("AMD", "cpu_cooler", "Wraith Stock Cooler"),
    "LAMINAR": ("INTEL", "cpu_cooler", "Laminar Stock Cooler"),
    "E97379": ("INTEL", "cpu_cooler", "Intel Stock Push-Pin Cooler"),
    "K69237": ("INTEL", "cpu_cooler", "Intel Laminar Stock Cooler"),
    "AK400": ("DEEPCOOL", "cpu_cooler", "AK400"),
    "AG400": ("DEEPCOOL", "cpu_cooler", "AG400"),
    "AK620": ("DEEPCOOL", "cpu_cooler", "AK620"),
    "AG620": ("DEEPCOOL", "cpu_cooler", "AG620"),
    "GAMMAXX": ("DEEPCOOL", "cpu_cooler", "GAMMAXX"),
    "LE500": ("DEEPCOOL", "cpu_cooler", "LE500"),
    "LE520": ("DEEPCOOL", "cpu_cooler", "LE520"),
    "LS520": ("DEEPCOOL", "cpu_cooler", "LS520"),
    "LS720": ("DEEPCOOL", "cpu_cooler", "LS720"),
    "LT520": ("DEEPCOOL", "cpu_cooler", "LT520"),
    "HYPER 212": ("COOLER MASTER", "cpu_cooler", "Hyper 212"),
    "MASTERLIQUID": ("COOLER MASTER", "cpu_cooler", "MasterLiquid"),
    "PEERLESS ASSASSIN": ("THERMALRIGHT", "cpu_cooler", "Peerless Assassin 120"),
    "PHANTOM SPIRIT": ("THERMALRIGHT", "cpu_cooler", "Phantom Spirit 120"),
    "NH-D15": ("NOCTUA", "cpu_cooler", "NH-D15"),
    "NH-U12S": ("NOCTUA", "cpu_cooler", "NH-U12S"),
    "LIQUID FREEZER": ("ARCTIC", "cpu_cooler", "Liquid Freezer"),
    "FREEZER 34": ("ARCTIC", "cpu_cooler", "Freezer 34 eSports"),
    "G700": ("RISE MODE", "cpu_cooler", "G700"),
    "WINTER BLACK": ("RISE MODE", "cpu_cooler", "Winter Black"),

    # PSUs
    "PYLON": ("XPG", "psu", "Pylon"),
    "CORE REACTOR": ("XPG", "psu", "Core Reactor"),
    "A550BN": ("MSI", "psu", "MAG A550BN"),
    "A650BN": ("MSI", "psu", "MAG A650BN"),
    "A750GL": ("MSI", "psu", "MAG A750GL"),
    "A850GL": ("MSI", "psu", "MAG A850GL"),
    "SUPERNOVA": ("EVGA", "psu", "SuperNOVA"),
    "FOCUS GX": ("SEASONIC", "psu", "Focus GX"),
    "NIDUS": ("PICHAU", "psu", "Nidus"),
    "THUNDER": ("MANCER", "psu", "Thunder"),

    # CPUs
    "RYZEN 9": ("AMD", "cpu", "Ryzen 9"),
    "RYZEN 7": ("AMD", "cpu", "Ryzen 7"),
    "RYZEN 5": ("AMD", "cpu", "Ryzen 5"),
    "RYZEN 3": ("AMD", "cpu", "Ryzen 3"),
    "RYZEN": ("AMD", "cpu", "Ryzen"),
    "DIFFUSED IN": ("AMD", "cpu", "Ryzen"),
    "ATHLON": ("AMD", "cpu", "Athlon"),
    "THREADRIPPER": ("AMD", "cpu", "Ryzen Threadripper"),
    "PHENOM": ("AMD", "cpu", "Phenom II"),
    "CORE ULTRA": ("INTEL", "cpu", "Core Ultra"),
    "CORE I9": ("INTEL", "cpu", "Core i9"),
    "CORE I7": ("INTEL", "cpu", "Core i7"),
    "CORE I5": ("INTEL", "cpu", "Core i5"),
    "CORE I3": ("INTEL", "cpu", "Core i3"),
    "INTEL CORE": ("INTEL", "cpu", "Core"),
    "PENTIUM": ("INTEL", "cpu", "Pentium"),
    "CELERON": ("INTEL", "cpu", "Celeron"),
    "XEON": ("INTEL", "cpu", "Xeon"),
    "CORE 2": ("INTEL", "cpu", "Core 2"),

    # Chassis / Gabinetes
    "4000D": ("CORSAIR", "case_chassis", "4000D Airflow"),
    "5000D": ("CORSAIR", "case_chassis", "5000D Airflow"),
    "3000D": ("CORSAIR", "case_chassis", "3000D Airflow"),
    "2500X": ("CORSAIR", "case_chassis", "2500X Dual Chamber"),
    "H5 FLOW": ("NZXT", "case_chassis", "H5 Flow"),
    "H7 FLOW": ("NZXT", "case_chassis", "H7 Flow"),
    "H9 FLOW": ("NZXT", "case_chassis", "H9 Flow Aquarium"),
    "H6 FLOW": ("NZXT", "case_chassis", "H6 Flow Dual Chamber"),
    "AIR 903": ("MONTECH", "case_chassis", "Air 903 Max"),
    "AIR 100": ("MONTECH", "case_chassis", "Air 100 ARGB"),
    "SKY TWO": ("MONTECH", "case_chassis", "Sky Two Aquarium"),
    "KING 95": ("MONTECH", "case_chassis", "King 95 Pro Curved"),
    "O11 DYNAMIC": ("LIAN LI", "case_chassis", "O11 Dynamic EVO"),
    "O11 VISION": ("LIAN LI", "case_chassis", "O11 Vision"),
    "LANCOOL": ("LIAN LI", "case_chassis", "Lancool 216"),
    "A4-H2O": ("LIAN LI", "case_chassis", "A4-H2O Mini-ITX"),
    "Q300L": ("COOLER MASTER", "case_chassis", "MasterBox Q300L"),
    "TD500": ("COOLER MASTER", "case_chassis", "TD500 Mesh V2"),
    "NR200": ("COOLER MASTER", "case_chassis", "MasterBox NR200P ITX"),
    "NR200P": ("COOLER MASTER", "case_chassis", "MasterBox NR200P ITX"),
    "CC560": ("DEEPCOOL", "case_chassis", "CC560"),
    "CH560": ("DEEPCOOL", "case_chassis", "CH560 Digital"),
    "WHEEL JACK": ("REDRAGON", "case_chassis", "Wheel Jack"),
    "WIDELOAD": ("REDRAGON", "case_chassis", "Wideload Pro Aquarium"),
    "GRAPPLE": ("REDRAGON", "case_chassis", "Grapple"),
    "GADIT": ("PICHAU", "case_chassis", "Gadit 2"),
    "HX710L": ("PICHAU", "case_chassis", "HX710L Aquarium"),
    "KAZAN": ("PICHAU", "case_chassis", "Kazan 2"),
    "POUTER": ("PICHAU", "case_chassis", "Pouter 3"),
    "GLASS 06": ("RISE MODE", "case_chassis", "Glass 06"),
    "GALAXY GLASS": ("RISE MODE", "case_chassis", "Galaxy Glass Aquarium"),
    "Z3 GLASS": ("RISE MODE", "case_chassis", "Z3 Glass"),
    "GOBLIN": ("MANCER", "case_chassis", "Goblin"),
    "KEVLAR": ("MANCER", "case_chassis", "Kevlar"),
    "NAROK": ("MANCER", "case_chassis", "Narok"),
    "WARD": ("MANCER", "case_chassis", "Ward Aquarium"),
}

DIRECT_BRANDS = [
    "PNY", "ASUS", "MSI", "GIGABYTE", "ZOTAC", "GALAX", "EVGA", "SAPPHIRE",
    "XFX", "POWERCOLOR", "ASROCK", "PALIT", "GAINWARD", "INNO3D", "COLORFUL",
    "MAXSUN", "BIOSTAR", "KINGSTON", "CORSAIR", "G.SKILL", "CRUCIAL",
    "TEAMGROUP", "ADATA", "XPG", "PATRIOT", "SAMSUNG", "SK HYNIX", "MANCER",
    "AMD", "INTEL", "DEEPCOOL", "COOLER MASTER", "NOCTUA", "THERMALRIGHT",
    "RISE MODE", "PICHAU", "BE QUIET", "ARCTIC", "ID-COOLING", "NZXT",
    "LIAN LI", "MONTECH", "REDRAGON",
]


def extract_dictionary_clues(raw_or_corrected_text: str) -> dict:
    """
    Pre-Inference Dictionary Anchor:
    Scans high-res OCR text against direct brand names, sub-brand product lines,
    and deterministic part-number regexes.
    """
    if not raw_or_corrected_text:
        return {"has_clue": False}

    upper = autocorrect_ocr_sentence(raw_or_corrected_text.upper())
    pn_info = decode_hardware_part_number(upper)

    detected_brand = pn_info.get("brand")
    detected_cat = pn_info.get("category")
    detected_series = pn_info.get("series")
    detected_chipset = pn_info.get("chipset")
    detected_socket = pn_info.get("socket")
    detected_cooler_type = pn_info.get("cooler_type")
    detected_vendor = None

    # Check product series -> brand + series inference (ordered by earliest position in text)
    series_hits = []
    for series_kw, (b_map, cat_map, tier_label) in SERIES_TO_BRAND_MAP.items():
        pos = upper.find(series_kw)
        if pos != -1:
            if series_kw == "RYZEN 3" and upper[pos:].startswith(("RYZEN 3RD", "RYZEN 3000")):
                continue
            series_hits.append((pos, b_map, cat_map, tier_label))
    if series_hits:
        series_hits.sort(key=lambda x: x[0])
        _, b_map, cat_map, tier_label = series_hits[0]
        if not detected_brand:
            detected_brand = b_map
        if not detected_cat and cat_map:
            detected_cat = cat_map
        if not detected_series:
            detected_series = tier_label

    # Check direct brand mentions (ordered by earliest position in text)
    if not detected_brand:
        tokens = upper.replace("-", " ").replace("/", " ").split()
        brand_hits = []
        for b in DIRECT_BRANDS:
            if b in tokens:
                brand_hits.append((tokens.index(b), b))
            elif len(b) >= 5 and b in upper:
                brand_hits.append((upper.find(b) + 100, b))
        if brand_hits:
            brand_hits.sort(key=lambda x: x[0])
            detected_brand = brand_hits[0][1]

    # Determine chip vendor (NVIDIA vs AMD vs Intel)
    if any(k in upper for k in ["GEFORCE", "RTX", "GTX"]) or (detected_brand in ("PNY", "GALAX", "EVGA", "ZOTAC", "PALIT", "GAINWARD", "INNO3D", "COLORFUL")):
        detected_vendor = "NVIDIA"
        if not detected_cat:
            detected_cat = "gpu"
    elif any(k in upper for k in ["RADEON", "RDNA", "RX "]) or (detected_brand in ("SAPPHIRE", "XFX", "POWERCOLOR")) or (detected_brand == "ASROCK" and detected_cat == "gpu"):
        detected_vendor = "AMD"
        if not detected_cat:
            detected_cat = "gpu"
    elif detected_cat == "cpu" and detected_brand in ("AMD", "INTEL"):
        detected_vendor = detected_brand
    elif detected_cat == "cpu_cooler" and detected_brand:
        detected_vendor = detected_brand
    elif "GDDR" in upper and not detected_cat:
        detected_cat = "gpu"

    # Deterministic RAM Speed, Latency, Generation and Capacity Extraction
    m_freq = re.findall(r"\b(1333|1600|1866|2133|2400|2666|2933|3000|3200|3600|4000|4800|5200|5600|6000|6400|7200)\s*(?:MHZ|MT/S|MTS)?\b", upper)
    detected_ram_speed = f"{m_freq[0]} MHz" if m_freq else pn_info.get("speed")

    m_lat = re.findall(r"\bCL\s*(14|15|16|17|18|19|20|22|28|30|32|36|38|40)\b", upper)
    detected_ram_latency = f"CL{m_lat[0]}" if m_lat else pn_info.get("latency")

    m_cap = re.findall(r"\b(4|8|16|32|64)\s*GB\b", upper)
    detected_ram_capacity = f"{m_cap[0]} GB" if m_cap else pn_info.get("capacity")

    m_ddr = re.findall(r"\b(DDR[345])\b", upper)
    detected_ram_gen = m_ddr[0] if m_ddr else pn_info.get("generation")
    if detected_ram_speed and not detected_ram_gen:
        try:
            sp_val = int(m_freq[0]) if m_freq else int(str(detected_ram_speed).split()[0])
            detected_ram_gen = "DDR5" if sp_val >= 4800 else "DDR4" if sp_val >= 2133 else "DDR3"
        except Exception:
            pass

    if (detected_ram_speed or (detected_ram_gen and "GDDR" not in upper) or detected_ram_latency) and not detected_cat:
        detected_cat = "ram"

    # Deterministic PSU Wattage, 80 Plus Rating and DC Output Extraction
    m_watt = re.findall(r"\b(300|400|450|500|550|600|650|700|750|800|850|1000|1200|1300|1600)\s*(?:W|WATTS|WATT)\b", upper)
    detected_psu_wattage = f"{m_watt[0]}W" if m_watt else pn_info.get("wattage")

    # If wattage not directly stated as '650W', check DC +12V rail amperage or total power label
    if not detected_psu_wattage:
        m_dc12 = re.findall(r"\+12V\s*[:=]?\s*(\d{1,2}(?:\.\d)?)\s*A|\bTOTAL\s*POWER\s*[:=]?\s*(\d{3,4})\s*W\b", upper)
        if m_dc12:
            for amps, total_w in m_dc12:
                if total_w:
                    detected_psu_wattage = f"{total_w}W"
                    break
                elif amps:
                    try:
                        calc_w = int(float(amps) * 12.0)
                        round_w = int(round(calc_w / 50.0) * 50)
                        detected_psu_wattage = f"{round_w}W"
                        break
                    except Exception:
                        pass

    m_80plus = re.findall(r"80\s*(?:SOYO\s*|\+40\S*\s*)*PLUS\s*(WHITE|BRONZE|SILVER|GOLD|PLATINUM|TITANIUM)?\b", upper)
    detected_psu_efficiency = (
        f"80 Plus {m_80plus[0].capitalize()}" if m_80plus and m_80plus[0]
        else ("80 Plus White" if m_80plus else pn_info.get("efficiency"))
    )

    is_psu_keyword = any(k in upper for k in [
        "POWER SUPPLY", "POWERSUPPLY", "SWITCHING POWER", "SWITCHINGPOWER",
        "ATX 3.0", "ATX3.0", "AC INPUT", "ACINPUT", "100-240V",
    ])
    if (detected_psu_wattage or detected_psu_efficiency or is_psu_keyword):
        detected_cat = "psu"
        detected_vendor = None
        if detected_brand == "EVGA" and not detected_psu_efficiency:
            detected_psu_efficiency = "80 Plus White" if "80" in upper and "PLUS" in upper else None

    # Deterministic Storage Form Factor, Capacity & Interface Extraction
    m_st_cap = re.findall(r"\b(120|128|240|250|256|480|500|512|960|1000|2000)\s*GB\b|\b([1248])\s*TB\b", upper)
    detected_storage_cap = (
        f"{m_st_cap[0][0]}GB" if (m_st_cap and m_st_cap[0][0])
        else (f"{m_st_cap[0][1]}TB" if (m_st_cap and m_st_cap[0][1]) else pn_info.get("capacity"))
    )
    detected_storage_ff = pn_info.get("storage_form_factor")
    if not detected_storage_ff:
        if any(k in upper for k in ["NVME", "M.2", "PCIE 4.0", "PCIE 3.0", "2280"]):
            detected_storage_ff = "M.2 2280 NVMe SSD"
        elif any(k in upper for k in ["7200RPM", "5400RPM", "BARRACUDA", "IRONWOLF", "3.5"]):
            detected_storage_ff = "3.5-inch Desktop HDD"
        elif any(k in upper for k in ["SATA III", "SATA 6GB", "SOLID STATE DRIVE", "A400", "BX500", "MX500", "870 EVO"]):
            detected_storage_ff = "2.5-inch SATA III SSD"
    if (detected_storage_ff or (detected_storage_cap and any(k in upper for k in ["SSD", "NVME", "SATA", "HDD", "SOLID STATE"]))) and not detected_cat:
        detected_cat = "storage"

    # Deterministic Chassis Form Factor & Glass Extraction
    has_aquarium = any(k in upper for k in ["AQUARIUM", "AQUARIO", "VIDRO CURVO", "DUAL CHAMBER", "DOUBLE GLASS"])
    m_ff = re.findall(r"\b(MID TOWER|MINI TOWER|MICRO ATX|MINI ITX|FULL TOWER|DUAL CHAMBER)\b", upper)
    detected_chassis_ff = m_ff[0].title() if m_ff else ("Dual Chamber Aquarium" if has_aquarium else None)
    if any(k in upper for k in ["GABINETE", "CHASSIS", "MID TOWER", "AQUARIO", "AQUARIUM"]) and not detected_cat:
        detected_cat = "case_chassis"
        detected_vendor = None

    has_clue = bool(detected_brand or detected_vendor or detected_series or detected_chipset or detected_socket or detected_ram_speed or detected_ram_gen or detected_psu_wattage or detected_storage_ff or detected_chassis_ff or pn_info.get("is_part_number"))
    return {
        "has_clue": has_clue,
        "brand": detected_brand,
        "vendor": detected_vendor,
        "category": detected_cat,
        "series": detected_series,
        "chipset": detected_chipset,
        "socket": detected_socket,
        "cooler_type": detected_cooler_type,
        "ram_specs": {
            "generation": detected_ram_gen,
            "speed": detected_ram_speed,
            "latency": detected_ram_latency,
            "capacity": detected_ram_capacity,
        },
        "storage_specs": {
            "form_factor": detected_storage_ff,
            "capacity": detected_storage_cap,
            "series": detected_series,
        },
        "psu_specs": {
            "wattage": detected_psu_wattage,
            "efficiency": detected_psu_efficiency,
        },
        "chassis_specs": {
            "form_factor": detected_chassis_ff,
            "has_aquarium_glass": has_aquarium,
        },
        "part_number_info": pn_info,
        "corrected_text": upper,
    }

def correct_ocr_token(token: str, threshold: float = 0.86) -> Tuple[str, float]:
    clean = token.upper().strip(".,:;-_/\\\"'()[]{}")
    if len(clean) < 3:
        return clean, 1.0

    # Specific common OCR symbol confusions (e.g. 5 vs S, 0 vs O)
    if clean in ("PLUS", "GOLD", "BRONZE", "WHITE", "PLATINUM", "TITANIUM", "POWER", "SUPPLY", "WATTS"):
        return clean, 1.0
    if clean == "DDRS":
        return "DDR5", 0.95
    if clean == "DDR4S":
        return "DDR4", 0.95
    if clean in ("GDDRS", "GDDR54G", "GDDR54GB", "GDDR54GE"):
        return "GDDR5", 0.95
    if clean in ("AMDA", "AMDO", "AMDD"):
        return "AMD", 0.95
    if clean in ("RADEO", "RADEONN"):
        return "RADEON", 0.95

    # CPU and Cooler domain typo fixes
    if clean in ("RYZENS", "RYZEN5"):
        return "RYZEN 5", 0.95
    if clean in ("DEEPCCOL", "DEEPCOOI"):
        return "DEEPCOOL", 0.95
    if clean in ("COOLERMASTER", "COOLERMASTE"):
        return "COOLER MASTER", 0.95
    if clean in ("LGA17OO", "LGA17O0", "LGA170O"):
        return "LGA1700", 0.95
    if clean in ("LGA12OO", "LGA12O0", "LGA120O"):
        return "LGA1200", 0.95
    if clean == "LGA115O":
        return "LGA1150", 0.95
    if clean == "LGA115S":
        return "LGA1155", 0.95
    if clean in ("WRA1TH", "WRAIT", "WRAITHH"):
        return "WRAITH", 0.95

    # Stopwords and any alphanumeric model/metric tokens (containing digits) must NEVER be fuzzy-mutated
    # (prevents 1080 -> 3080, RX6600 -> 6600, GDDR54GB -> DDR4)
    if clean in PCB_STOPWORDS or any(ch.isdigit() for ch in clean):
        return clean, 1.0

    if clean in ("POWERED", "CONSOLES", "GAMERS", "GAMERSPLAY", "MILLION", "GRAPHICS", "GRAPHICSCAR", "ARCHITECTUR", "ARCHITECTURE", "MEMORY", "EDITION"):
        return clean, 1.0

    # If already an exact match in our dictionary
    if clean in HARDWARE_DOMAIN_VOCABULARY:
        return clean, 1.0

    best_match = clean
    best_score = 0.0

    for word in HARDWARE_DOMAIN_VOCABULARY:
        if any(ch.isdigit() for ch in word):
            continue
        if abs(len(clean) - len(word)) > 2:
            continue
        score = JaroWinkler.similarity(clean, word)
        if score > best_score:
            best_score = score
            best_match = word

    if best_score >= threshold:
        return best_match, round(best_score, 3)
    return clean, round(best_score, 3)

def autocorrect_ocr_sentence(sentence: str) -> str:
    import re
    s = sentence.upper()
    # Pre-split glued hardware tokens (e.g. RX6600 -> RX 6600, RTX3060 -> RTX 3060, GDDR54GB -> GDDR5 4GB)
    s = re.sub(r"GEFORCERTX", "GEFORCE RTX", s)
    s = re.sub(r"GEFORCEGTX", "GEFORCE GTX", s)
    s = re.sub(r"RADEONRX", "RADEON RX", s)
    s = re.sub(r"ONAMDRADEON", "ON AMD RADEON", s)
    s = re.sub(r"\b(RTX|GTX|RX|GT)(\d{3,4})\b", r"\1 \2", s)
    s = re.sub(r"\bRX\s*55\b", "RX 550", s)
    s = re.sub(r"\bGDDR([3456])\s*(\d+G[B]?[E]?)\b", r"GDDR\1 \2", s)
    s = re.sub(r"\bAMDA\b", "AMD", s)

    # CPU & Cooler token normalization
    s = re.sub(r"\b3ROGEN\b", "3RD GEN", s)
    s = re.sub(r"\b3RDGEN\b", "3RD GEN", s)
    s = re.sub(r"\b(\d{1,2})THGEN\b", r"\1TH GEN", s)
    s = re.sub(r"\bRYZENS\b", "RYZEN 5", s)
    s = re.sub(r"\bRYZEN\s*S\b", "RYZEN 5", s)
    s = re.sub(r"\bRYZEN([3579])(\d{4}[A-Z0-9]*)\b", r"RYZEN \1 \2", s)
    s = re.sub(r"\bRYZEN([3579])(?!\s*RD\b)\b", r"RYZEN \1", s)
    s = re.sub(r"\bCOREI([3579])[- ]?(\d{3,5}[A-Z]*)\b", r"CORE I\1-\2", s)
    s = re.sub(r"\bI([3579])(\d{4,5}[A-Z]*)\b", r"I\1-\2", s)
    s = re.sub(r"\bCOREI([3579])\b", r"CORE I\1", s)
    s = re.sub(r"\bCOREI\s*([3579])\b", r"CORE I\1", s)
    s = re.sub(r"\bCORE\s*I\s*([3579])\b", r"CORE I\1", s)
    # Fix OCR letter 'O' inside 4-5 digit CPU model numbers (e.g. 56OOX -> 5600X, 124OOF -> 12400F)
    s = re.sub(r"\b(\d{1,3})O([O0])([A-Z0-9]*)\b", lambda m: f"{m.group(1)}00{m.group(3)}", s)
    s = re.sub(r"\b(\d{2,4})O([A-Z]*)\b", r"\g<1>0\2", s)
    s = re.sub(r"\bLGA\s*17O[O0]\b", "LGA1700", s)
    s = re.sub(r"\bLGA\s*12O[O0]\b", "LGA1200", s)
    s = re.sub(r"\bLGA\s*115O\b", "LGA1150", s)
    s = re.sub(r"\bLGA\s*115S\b", "LGA1155", s)
    s = re.sub(r"\bLGA\s*18S1\b", "LGA1851", s)
    s = re.sub(r"\bDEEPCCOL\b", "DEEPCOOL", s)
    s = re.sub(r"\bCOOLERMASTER\b", "COOLER MASTER", s)
    s = re.sub(r"\bPEERLESSASSASSIN\b", "PEERLESS ASSASSIN", s)
    s = re.sub(r"\bPHANTOMSPIRIT\b", "PHANTOM SPIRIT", s)
    s = re.sub(r"\bRISEMODE\b", "RISE MODE", s)
    s = re.sub(r"\bWRA1TH\b", "WRAITH", s)
    s = re.sub(r"\bWRAIT\b", "WRAITH", s)
    s = re.sub(r"\b(?:ABSOGL|RBSOGL|A8SOGL)\b", "A850GL", s)
    s = re.sub(r"\b(?:A7SOGL|A75OGL)\b", "A750GL", s)
    s = re.sub(r"\b(?:A65OBN|A6SOBN)\b", "A650BN", s)
    s = re.sub(r"\b(?:A55OBN|A5SOBN)\b", "A550BN", s)
    s = re.sub(r"SWITCHINGPOWERSUPPLY", "SWITCHING POWER SUPPLY", s)
    s = re.sub(r"ATXPOWERSUPPLY|ATXPOWER\s+SUPPLY", "ATX POWER SUPPLY", s)
    s = re.sub(r"(\d{3,4})\s*WATTPOWERSUPPLY", r"\1W POWER SUPPLY", s)
    s = re.sub(r"\b(\d{3,4})WATT\b", r"\1W", s)
    s = re.sub(r"COOLERMASTER", "COOLER MASTER", s)
    s = re.sub(r"\bSI(1000|2000|4000)DM", r"ST\1DM", s)

    tokens = s.split()
    corrected_tokens = []
    for tok in tokens:
        c_tok, _ = correct_ocr_token(tok)
        corrected_tokens.append(c_tok)
    return " ".join(corrected_tokens)

if __name__ == "__main__":
    test_cases = [
        "KINOSTO FURY DDR4",
        "FUY BEAST 16GB",
        "ASU DUAL GEFORC RTX 3060",
        "PASSED RVS DDRS UDIMM",
        "SROCK CHALLENGER PRO RADEON",
        "RYZENS 5600X AM4",
        "RYZEN7 7800X3D",
        "COREI5 12400F LGA17OO",
        "DEEPCCOL AK400 COOLERMASTER HYPER 212",
        "AMD WRA1TH STEALTH COOLER",
        "100-000000065 DIFFUSED IN TAIWAN",
    ]
    print("[*] Running Domain OCR Autocorrect Demonstrations:")
    for tc in test_cases:
        corrected = autocorrect_ocr_sentence(tc)
        clues = extract_dictionary_clues(tc)
        print(f"  Raw:       '{tc}'")
        print(f"  Corrected: '{corrected}'")
        print(f"  Clues:     cat={clues.get('category')} brand={clues.get('brand')} chipset={clues.get('chipset')} socket={clues.get('socket')} cooler={clues.get('cooler_type')}\n")
