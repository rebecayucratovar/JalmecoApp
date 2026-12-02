"""Sube el volumen de las grabaciones recibidas (lo mismo que hace el worker cada minuto).

Para probar en desarrollo sin arrancar el worker, que además consultaría Odoo.
"""
from django.core.management.base import BaseCommand

from llamadas.servicios import procesar_pendientes


class Command(BaseCommand):
    help = 'Sube el volumen (FFmpeg) de las grabaciones recibidas.'

    def handle(self, *args, **options):
        self.stdout.write(f'Grabaciones procesadas: {procesar_pendientes(limite=100)}')
