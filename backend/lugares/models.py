"""
Lugares autorizados (clientes de Odoo, oficina, almacén, proveedores…) y las paradas revisadas.

Una parada es "autorizada" si cae dentro del radio de un lugar activo. Las que no, salen en la
pantalla "Revisión", donde el admin las marca como justificadas o agrega el lugar.
"""
from django.contrib.gis.db import models as gis
from django.db import models
from django.db.models import Q
from django.utils import timezone


class LugarTipo(models.TextChoices):
    CLIENTE_MANTENIMIENTO = 'cliente_mantenimiento', 'Cliente de mantenimiento'
    CLIENTE_INSTALACION = 'cliente_instalacion', 'Cliente de instalación'
    OFICINA = 'oficina', 'Oficina'
    ALMACEN = 'almacen', 'Almacén'
    PROVEEDOR = 'proveedor', 'Proveedor'
    OTRO = 'otro', 'Otro'


class LugarUbicacion(models.TextChoices):
    OK = 'ok', 'Ubicado'
    PENDIENTE = 'pendiente', 'Por ubicar'  # tiene un enlace corto de Google Maps: lo abre el worker
    SIN_DATOS = 'sin_datos', 'Sin ubicación'  # hay que cargarla a mano


class Lugar(models.Model):
    Tipo = LugarTipo
    Ubicacion = LugarUbicacion

    nombre = models.CharField(max_length=200)
    tipo = models.CharField(max_length=30, choices=Tipo.choices, default=Tipo.OTRO)
    ciudad = models.CharField(max_length=60, blank=True, default='')
    direccion = models.CharField(max_length=300, blank=True, default='')
    punto = gis.PointField(geography=True, srid=4326, null=True, blank=True)
    radio_m = models.PositiveSmallIntegerField(default=150)
    activo = models.BooleanField(default=True)
    ubicacion = models.CharField(max_length=12, choices=Ubicacion.choices, default=Ubicacion.SIN_DATOS)
    enlace_mapa = models.TextField(blank=True, default='')  # el de Odoo (Google Maps)
    intentos_ubicar = models.PositiveSmallIntegerField(default=0)
    # Clientes importados de Odoo (solo lectura): res.partner.id
    odoo_partner_id = models.IntegerField(null=True, blank=True, unique=True)
    creado_en = models.DateTimeField(default=timezone.now)
    actualizado_en = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'lugar'
        verbose_name = 'lugar autorizado'
        verbose_name_plural = 'lugares autorizados'
        ordering = ['nombre']
        indexes = [models.Index(fields=['activo', 'ubicacion'], name='idx_lugar_activo')]
        constraints = [
            models.CheckConstraint(condition=Q(tipo__in=LugarTipo.values), name='lugar_tipo_valido'),
            models.CheckConstraint(condition=Q(ubicacion__in=LugarUbicacion.values), name='lugar_ubicacion_valida'),
            models.CheckConstraint(condition=Q(radio_m__gte=30, radio_m__lte=2000), name='lugar_radio_rango'),
        ]

    def __str__(self):
        return self.nombre

    @property
    def lat(self):
        return self.punto.y if self.punto else None

    @property
    def lng(self):
        return self.punto.x if self.punto else None


class ParadaRevisada(models.Model):
    """Una parada fuera de lugar que el admin marcó como justificada (se identifica por persona + inicio)."""

    tecnico = models.ForeignKey('usuarios.Tecnico', on_delete=models.CASCADE, related_name='paradas_revisadas')
    inicio = models.DateTimeField()
    fin = models.DateTimeField()
    punto = gis.PointField(geography=True, srid=4326)
    nota = models.CharField(max_length=300, blank=True, default='')
    revisada_por = models.ForeignKey('usuarios.Administrador', on_delete=models.SET_NULL, null=True, blank=True)
    revisada_en = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'parada_revisada'
        verbose_name = 'parada justificada'
        verbose_name_plural = 'paradas justificadas'
        indexes = [models.Index(fields=['tecnico', 'inicio'], name='idx_parada_revisada')]
