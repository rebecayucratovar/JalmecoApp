import datetime

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q


class Configuracion(models.Model):
    """Parámetros globales del sistema (una sola fila)."""

    id = models.AutoField(primary_key=True)
    retencion_meses = models.IntegerField(default=12)  # borrar datos más viejos
    # Audios de llamadas: se borran pasados N días (quedan los datos de la llamada y la auditoría)
    grabaciones_retencion_dias = models.IntegerField(default=90)
    # MÁXIMO de huellas por persona y día: a cada una le tocan al azar entre 0 y este número
    verificaciones_por_dia = models.IntegerField(default=2)
    verificacion_limite_min = models.IntegerField(default=3)  # minutos para responder
    # Cada cuánto leer la asistencia (entrada/salida) de Odoo: 1 a 10 min (el panel ofrece 1, 2, 5 y 10).
    # Más minutos = menos consultas a Odoo, pero la jornada se abre/cierra con ese retraso.
    odoo_sync_min = models.IntegerField(default=2, validators=[MinValueValidator(1), MaxValueValidator(10)])
    espejo_odoo_min = models.IntegerField(default=8)  # subir última ubicación a Odoo
    # Horario laboral esperado. El almuerzo NO es una franja fija: es el hueco entre la salida y la
    # entrada marcadas en Odoo (horario continuo = no marca y se sigue registrando). Solo informativo:
    # la jornada real la marcan la entrada/salida de Odoo.
    horario_inicio = models.TimeField(default=datetime.time(8, 0))
    horario_fin = models.TimeField(default=datetime.time(18, 0))
    # Si no marca salida en Odoo, la jornada se cierra sola N horas después del fin del horario
    # (horas extra: hay quienes se quedan hasta las 21:00; por eso 4 h por defecto → 22:00)
    cierre_auto_horas = models.IntegerField(default=4, validators=[MinValueValidator(1), MaxValueValidator(8)])
    # Captura GPS de la app: un punto cada vez que se mueve N metros, o cada N segundos si
    # está quieto (así el panel sabe que sigue conectado aunque no se mueva).
    gps_distancia_m = models.IntegerField(default=25, validators=[MinValueValidator(5), MaxValueValidator(500)])
    gps_intervalo_seg = models.IntegerField(default=120, validators=[MinValueValidator(30), MaxValueValidator(900)])
    # Alertas del worker: "Sin conexión" si no llegan datos en N minutos (en jornada, fuera del
    # almuerzo) y "Batería baja" al bajar de N % (una vez por jornada). 30 min porque dentro del
    # ducto del ascensor se pierde la señal durante un mantenimiento (dura hasta ~30 min).
    sin_conexion_min = models.IntegerField(default=30, validators=[MinValueValidator(3), MaxValueValidator(120)])
    bateria_baja_pct = models.IntegerField(default=15, validators=[MinValueValidator(5), MaxValueValidator(50)])
    # "Parada fuera de lugar": quieto N minutos donde no hay lugar autorizado (0 = sin alerta; la
    # pantalla Revisión usa el mismo mínimo, o 20 min si está en 0)
    parada_fuera_min = models.IntegerField(default=30, validators=[MaxValueValidator(240)])
    # A quién se envían las alertas por correo (separados por coma). Vacío = a todos los
    # administradores activos.
    alertas_correos = models.TextField(blank=True, default='')
    # Estado (no es un parámetro): última sincronización correcta con Odoo. Se va pisando.
    odoo_ultima_sync_ok = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'configuracion'
        verbose_name = 'configuración'
        verbose_name_plural = 'configuración'
        constraints = [
            models.CheckConstraint(condition=Q(odoo_sync_min__gte=1, odoo_sync_min__lte=10),
                                   name='configuracion_odoo_sync_min_rango'),
            models.CheckConstraint(condition=Q(cierre_auto_horas__gte=1, cierre_auto_horas__lte=8),
                                   name='configuracion_cierre_auto_horas_rango'),
            models.CheckConstraint(condition=Q(gps_distancia_m__gte=5, gps_distancia_m__lte=500),
                                   name='configuracion_gps_distancia_rango'),
            models.CheckConstraint(condition=Q(gps_intervalo_seg__gte=30, gps_intervalo_seg__lte=900),
                                   name='configuracion_gps_intervalo_rango'),
            models.CheckConstraint(condition=Q(sin_conexion_min__gte=3, sin_conexion_min__lte=120),
                                   name='configuracion_sin_conexion_rango'),
            models.CheckConstraint(condition=Q(bateria_baja_pct__gte=5, bateria_baja_pct__lte=50),
                                   name='configuracion_bateria_baja_rango'),
            models.CheckConstraint(condition=Q(parada_fuera_min=0) | Q(parada_fuera_min__gte=10, parada_fuera_min__lte=240),
                                   name='configuracion_parada_fuera_rango'),
            models.CheckConstraint(condition=Q(grabaciones_retencion_dias__gte=7, grabaciones_retencion_dias__lte=730),
                                   name='configuracion_grabaciones_retencion_rango'),
        ]

    def __str__(self):
        return 'Configuración del sistema'

    @classmethod
    def actual(cls):
        """La única fila de configuración (la crea con valores por defecto si faltara)."""
        return cls.objects.order_by('id').first() or cls.objects.create()

    def destinatarios_alertas(self):
        """Correos que reciben las alertas (los de `alertas_correos`, o los administradores activos)."""
        correos = [c.strip() for c in self.alertas_correos.replace(';', ',').split(',') if c.strip()]
        if correos:
            return correos
        from usuarios.models import Administrador
        return list(Administrador.objects.filter(activo=True).values_list('email', flat=True))

    @property
    def horario_texto(self):
        return f'{self.horario_inicio:%H:%M}–{self.horario_fin:%H:%M}'
