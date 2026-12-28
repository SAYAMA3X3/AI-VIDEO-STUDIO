"""Almacenamiento de archivos. Hoy es una carpeta local; para usar la nube basta con otra
clase que ofrezca los mismos cuatro métodos."""

import uuid
from functools import lru_cache
from pathlib import Path

from .config import get_settings


class LocalStorage:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root):
            raise ValueError("Ruta fuera del almacenamiento")
        return path

    def save(self, key: str, data: bytes) -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_name(path.name + ".tmp")
        temporary.write_bytes(data)
        temporary.replace(path)

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)


@lru_cache
def get_storage() -> LocalStorage:
    return LocalStorage(get_settings().storage_dir)


def original_key(asset_id: uuid.UUID) -> str:
    return f"assets/{asset_id}/original"


def vision_key(asset_id: uuid.UUID) -> str:
    """Copia reducida en JPEG que se envía al asistente."""
    return f"assets/{asset_id}/vision.jpg"


def delete_asset_files(asset_id: uuid.UUID) -> None:
    storage = get_storage()
    storage.delete(original_key(asset_id))
    storage.delete(vision_key(asset_id))
