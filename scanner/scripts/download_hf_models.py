"""
Downloads the official Steely Scanner IA ONNX/PyTorch weights and centroids
from Hugging Face Hub (https://huggingface.co/FabriThomas/SteelyScanner).

Usage:
    pip install huggingface_hub
    python scanner/scripts/download_hf_models.py
"""

from pathlib import Path
from huggingface_hub import snapshot_download

REPO_ID = "FabriThomas/SteelyScanner"
TARGET_DIR = Path(__file__).resolve().parent.parent / "models"


def main() -> None:
    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Downloading models from https://huggingface.co/{REPO_ID} -> {TARGET_DIR} ...")
    snapshot_download(
        repo_id=REPO_ID,
        local_dir=str(TARGET_DIR),
        local_dir_use_symlinks=False,
    )
    print("Done! All ONNX/PyTorch weights, OCR model, and centroids are ready.")


if __name__ == "__main__":
    main()
