"""Ayudas de fecha y hora en hora local America/La_Paz."""
from django.utils import timezone


def hoy_a_las(momento, hora):
    """El mismo día local (La Paz) que `momento`, a la hora `hora` (datetime con zona)."""
    local = timezone.localtime(momento)
    return local.replace(hour=hora.hour, minute=hora.minute, second=0, microsecond=0)
