"""
Dónde viven los audios: GRABACIONES_DIR (un volumen de Docker, nunca dentro del contenedor ni del
repositorio). Más adelante el worker los copiará al NAS por el túnel (ver docs/grabacion-llamadas.md).

Estructura: AAAA/MM/DD/t<técnico>_<huella>.m4a (+ _norm.m4a la copia con el volumen normalizado).
"""
import hashlib
import os
import uuid
from pathlib import Path

from django.conf import settings
from django.utils import timezone


class HuellaNoCoincide(Exception):
    pass


def raiz() -> Path:
    return Path(settings.GRABACIONES_DIR)


def ruta(relativa: str) -> Path:
    p = (raiz() / relativa).resolve()
    if raiz().resolve() not in p.parents:
        raise ValueError('Ruta fuera de la carpeta de grabaciones')
    return p


def guardar(subido, sha_esperado: str, tecnico_id: int, inicio) -> tuple[str, int]:
    """
    Copia el archivo subido calculando su SHA-256; si no coincide con el del celular, lo descarta
    (HuellaNoCoincide). Escribe en un temporal y lo mueve al final (nunca queda un archivo a medias).
    Devuelve (ruta relativa, tamaño).
    """
    tmp_dir = raiz() / 'tmp'
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp = tmp_dir / f'{uuid.uuid4().hex}.part'
    h = hashlib.sha256()
    tamano = 0
    try:
        with open(tmp, 'wb') as f:
            for trozo in subido.chunks():
                h.update(trozo)
                f.write(trozo)
                tamano += len(trozo)
            f.flush()
            os.fsync(f.fileno())
        if h.hexdigest() != sha_esperado.lower():
            raise HuellaNoCoincide()
        local = timezone.localtime(inicio)
        relativa = f'{local:%Y/%m/%d}/t{tecnico_id}_{sha_esperado[:16].lower()}.m4a'
        destino = raiz() / relativa
        destino.parent.mkdir(parents=True, exist_ok=True)
        os.replace(tmp, destino)
        return relativa, tamano
    finally:
        tmp.unlink(missing_ok=True)


def borrar(relativa: str):
    if relativa:
        ruta(relativa).unlink(missing_ok=True)
