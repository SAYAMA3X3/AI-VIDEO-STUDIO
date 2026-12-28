import io
from dataclasses import dataclass

from PIL import Image, ImageCms, ImageOps

MEDIA_TYPES = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
MAX_PIXELS = 50_000_000
VISION_EDGE = 1568


class InvalidImage(ValueError):
    pass


@dataclass
class ProcessedImage:
    media_type: str
    width: int
    height: int
    vision_jpeg: bytes


def process_image(data: bytes) -> ProcessedImage:
    """Comprueba el contenido real del archivo y prepara la copia para el asistente."""
    try:
        image = Image.open(io.BytesIO(data), formats=list(MEDIA_TYPES))
        media_type = MEDIA_TYPES[image.format or ""]
        if image.width * image.height > MAX_PIXELS:
            raise InvalidImage("La imagen supera los 50 megapíxeles.")
        profile = image.info.get("icc_profile")
        image.load()
        image = ImageOps.exif_transpose(image)
    except InvalidImage:
        raise
    except Exception as error:
        raise InvalidImage("El archivo no es una imagen JPG, PNG o WebP válida.") from error

    width, height = image.size
    image.thumbnail((VISION_EDGE, VISION_EDGE))
    if image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info:
        rgba = image.convert("RGBA")
        image = Image.new("RGB", rgba.size, "white")
        image.paste(rgba, mask=rgba.getchannel("A"))
    elif profile and image.mode in ("RGB", "CMYK", "L"):
        try:
            image = ImageCms.profileToProfile(
                image,
                ImageCms.ImageCmsProfile(io.BytesIO(profile)),
                ImageCms.createProfile("sRGB"),
                outputMode="RGB",
            )
        except (ImageCms.PyCMSError, OSError):
            pass  # Perfil dañado: se usa la imagen tal cual.
    output = io.BytesIO()
    image.convert("RGB").save(output, "JPEG", quality=88)
    return ProcessedImage(media_type, width, height, output.getvalue())
