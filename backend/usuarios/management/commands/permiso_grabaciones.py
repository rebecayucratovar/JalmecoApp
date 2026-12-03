"""
Da o quita a un administrador del panel el permiso de escuchar y descargar grabaciones de llamadas.

Uso:
  python manage.py permiso_grabaciones --email gerencia@empresa.com           (dar)
  python manage.py permiso_grabaciones --email gerencia@empresa.com --quitar  (quitar)
  python manage.py permiso_grabaciones --lista                                (quién lo tiene)
"""
from django.core.management.base import BaseCommand, CommandError

from usuarios.models import Administrador


class Command(BaseCommand):
    help = 'Da o quita el permiso "Puede escuchar grabaciones" a un administrador del panel.'

    def add_arguments(self, parser):
        parser.add_argument('--email')
        parser.add_argument('--quitar', action='store_true')
        parser.add_argument('--lista', action='store_true')

    def handle(self, *args, email=None, quitar=False, lista=False, **options):
        if lista or not email:
            for a in Administrador.objects.order_by('nombre'):
                marca = 'SÍ' if a.puede_escuchar_grabaciones else 'no'
                self.stdout.write(f'{marca:>3}  {a.nombre} <{a.email}>{"" if a.activo else " (inactivo)"}')
            if not email:
                return
        admin = Administrador.objects.filter(email__iexact=email.strip()).first()
        if admin is None:
            raise CommandError(f'No hay un administrador con el correo {email}. Usa --lista para ver los que hay.')
        admin.puede_escuchar_grabaciones = not quitar
        admin.save(update_fields=['puede_escuchar_grabaciones'])
        accion = 'ya NO puede' if quitar else 'ahora puede'
        self.stdout.write(self.style.SUCCESS(f'{admin.nombre} {accion} escuchar grabaciones.'))
