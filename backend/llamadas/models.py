"""
Grabaciones de llamadas de trabajo (solo en jornada). El celular sube el audio con su huella SHA-256;
el servidor la verifica, lo guarda y el worker crea una copia con el volumen normalizado (FFmpeg).
El original no se toca (su huella es la prueba de que no se alteró).
"""
from django.db import models
from django.utils import timezone


class Grabacion(models.Model):
    class Canal(models.TextChoices):
        TELEFONO = 'telefono', 'Teléfono'
        WHATSAPP = 'whatsapp', 'WhatsApp'
        VOIP = 'voip', 'Otra app'

    class Direccion(models.TextChoices):
        ENTRANTE = 'entrante', 'Entrante'
        SALIENTE = 'saliente', 'Saliente'
        DESCONOCIDA = '', 'Sin dato'

    class Estado(models.TextChoices):
        RECIBIDA = 'recibida', 'Por procesar'      # falta subir el volumen
        LISTA = 'lista', 'Lista'
        ERROR = 'error', 'No se pudo procesar'     # se escucha el original
        BORRADA = 'borrada', 'Borrada'             # pasó la retención: quedan los datos, no el audio

    tecnico = models.ForeignKey('usuarios.Tecnico', on_delete=models.PROTECT, related_name='grabaciones')
    jornada = models.ForeignKey('jornadas.Jornada', on_delete=models.SET_NULL, null=True, blank=True,
                                related_name='grabaciones')
    canal = models.CharField(max_length=10, choices=Canal.choices)
    direccion = models.CharField(max_length=10, choices=Direccion.choices, blank=True, default='')
    numero = models.CharField(max_length=40, blank=True, default='')
    inicio = models.DateTimeField()
    fin = models.DateTimeField()
    duracion_s = models.PositiveIntegerField()
    duracion_llamada_s = models.PositiveIntegerField(null=True, blank=True)  # registro de llamadas (teléfono)
    tamano = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64)
    equipo_id = models.CharField(max_length=64, blank=True, default='')
    equipo = models.CharField(max_length=120, blank=True, default='')
    fuente = models.CharField(max_length=40, blank=True, default='')  # fuente de audio de Android
    archivo = models.CharField(max_length=300)  # original, relativo a GRABACIONES_DIR
    archivo_procesado = models.CharField(max_length=300, blank=True, default='')
    estado = models.CharField(max_length=10, choices=Estado.choices, default=Estado.RECIBIDA)
    intentos = models.PositiveSmallIntegerField(default=0)
    error = models.TextField(blank=True, default='')
    recibida_en = models.DateTimeField(default=timezone.now)
    procesada_en = models.DateTimeField(null=True, blank=True)
    borrada_en = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'grabacion'
        verbose_name = 'grabación'
        verbose_name_plural = 'grabaciones'
        constraints = [
            # Reintentos del celular: misma persona + misma huella = la misma grabación
            models.UniqueConstraint(fields=['tecnico', 'sha256'], name='grabacion_tecnico_sha256_unica'),
        ]
        indexes = [
            models.Index(fields=['inicio'], name='grabacion_inicio_idx'),
            models.Index(fields=['tecnico', 'inicio'], name='grabacion_tecnico_inicio_idx'),
            models.Index(fields=['estado'], name='grabacion_estado_idx'),
        ]

    def __str__(self):
        return f'{self.get_canal_display()} de {self.tecnico} · {timezone.localtime(self.inicio):%d/%m/%Y %H:%M}'


class AccesoGrabacion(models.Model):
    """Auditoría: cada vez que alguien del panel escucha o descarga una grabación."""

    class Accion(models.TextChoices):
        ESCUCHAR = 'escuchar', 'Escuchó'
        DESCARGAR = 'descargar', 'Descargó'

    grabacion = models.ForeignKey(Grabacion, on_delete=models.CASCADE, related_name='accesos')
    administrador = models.ForeignKey('usuarios.Administrador', on_delete=models.SET_NULL, null=True)
    accion = models.CharField(max_length=10, choices=Accion.choices)
    ip = models.GenericIPAddressField(null=True, blank=True)
    en = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = 'acceso_grabacion'
        verbose_name = 'acceso a grabación'
        verbose_name_plural = 'accesos a grabaciones'
        ordering = ['-en']
