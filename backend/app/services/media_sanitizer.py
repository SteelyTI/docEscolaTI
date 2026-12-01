"""Tratamento de fotos: WebP de até 300 KB, sem EXIF nem GPS.

Atende ADR-11, STY016-RN02 e RB-06.
"""

import hashlib
import io

from PIL import Image, ImageOps

MAX_WEBP_BYTES = 300 * 1024  # limite de 300 KB (EDTS-373 / ADR-11)
MAX_PHOTOS_PER_LISTING = 6
MIN_SIDE = 400  # a redução de tamanho para quando o maior lado chega aqui


class ImageTooLargeError(ValueError):
    """A foto não coube no limite mesmo depois de reduzida."""


def sanitize_to_webp_no_exif(
    raw_bytes: bytes, max_bytes: int = MAX_WEBP_BYTES
) -> tuple[bytes, int, int, str]:
    """Valida os bytes da imagem, remove EXIF, GPS e XMP e comprime para WebP de até
    `max_bytes` (300 KB).

    Devolve `(bytes_webp, largura, altura, sha256)`. Levanta `ImageTooLargeError` se nem
    reduzida a foto cabe no limite.
    """
    with Image.open(io.BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        mode = "RGBA" if img.mode in ("RGBA", "LA", "P") else "RGB"
        if img.mode != mode:
            img = img.convert(mode)

        # Imagem nova, só com os pixels: nenhum metadado sobrevive.
        clean_img = Image.new(mode, img.size)
        clean_img.paste(img)

        # Reduz se for grande, mantendo a proporção.
        max_dim = 1600
        if clean_img.width > max_dim or clean_img.height > max_dim:
            clean_img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

        quality = 85
        best_bytes = b""
        while quality >= 25:
            buf = io.BytesIO()
            clean_img.save(buf, format="WEBP", quality=quality, method=6)
            data = buf.getvalue()
            best_bytes = data
            if len(data) <= max_bytes:
                break
            quality -= 15

        # Ainda acima do limite: diminui as dimensões (de qualquer proporção) e grava de novo.
        while len(best_bytes) > max_bytes and max(clean_img.width, clean_img.height) > MIN_SIDE:
            clean_img = clean_img.resize(
                (max(1, int(clean_img.width * 0.75)), max(1, int(clean_img.height * 0.75))),
                Image.Resampling.LANCZOS,
            )
            buf = io.BytesIO()
            clean_img.save(buf, format="WEBP", quality=60, method=6)
            best_bytes = buf.getvalue()

        if len(best_bytes) > max_bytes:
            raise ImageTooLargeError("A foto não pôde ser reduzida ao limite de 300 KB.")

        sha256_hex = hashlib.sha256(best_bytes).hexdigest()
        return best_bytes, clean_img.width, clean_img.height, sha256_hex
