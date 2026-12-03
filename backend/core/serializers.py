"""Configuración del sistema para el panel (pantalla Configuración)."""
import re

from django.conf import settings
from django.core.validators import validate_email
from django.core.exceptions import ValidationError as ErrorDjango
from rest_framework import serializers

from .models import Configuracion

HORA = '%H:%M'
MAX_CORREOS = 10


def _rango(minimo, maximo):
    return {'min_value': minimo, 'max_value': maximo}


class ConfiguracionSerializer(serializers.ModelSerializer):
    """
    Lectura y edición (parcial) de la única fila de `configuracion`. `alertas_destinatarios` es solo
    lectura: a quién llegan hoy.
    """

    horario_inicio = serializers.TimeField(format=HORA)
    horario_fin = serializers.TimeField(format=HORA)
    cierre_auto_horas = serializers.IntegerField(**_rango(1, 8))
    verificaciones_por_dia = serializers.IntegerField(**_rango(1, 4))
    verificacion_limite_min = serializers.IntegerField(**_rango(1, 15))
    gps_distancia_m = serializers.IntegerField(**_rango(5, 500))
    gps_intervalo_seg = serializers.IntegerField(**_rango(30, 900))
    sin_conexion_min = serializers.IntegerField(**_rango(3, 120))
    bateria_baja_pct = serializers.IntegerField(**_rango(5, 50))
    parada_fuera_min = serializers.IntegerField(**_rango(0, 240))
    alertas_correos = serializers.CharField(allow_blank=True, max_length=2000)
    alertas_destinatarios = serializers.SerializerMethodField()
    correo_activo = serializers.SerializerMethodField()  # hay servidor SMTP en backend/.env
    retencion_meses = serializers.IntegerField(**_rango(1, 36))
    grabaciones_retencion_dias = serializers.IntegerField(**_rango(7, 730))
    odoo_sync_min = serializers.IntegerField(**_rango(1, 10))
    espejo_odoo_min = serializers.IntegerField(**_rango(5, 60))

    class Meta:
        model = Configuracion
        fields = [
            'horario_inicio', 'horario_fin', 'cierre_auto_horas',
            'verificaciones_por_dia', 'verificacion_limite_min',
            'gps_distancia_m', 'gps_intervalo_seg',
            'sin_conexion_min', 'bateria_baja_pct', 'parada_fuera_min', 'alertas_correos', 'alertas_destinatarios', 'correo_activo',
            'retencion_meses', 'grabaciones_retencion_dias', 'odoo_sync_min', 'espejo_odoo_min',
        ]

    def get_alertas_destinatarios(self, config):
        return config.destinatarios_alertas()

    def get_correo_activo(self, config):
        return bool(settings.EMAIL_HOST)

    def validate_parada_fuera_min(self, valor):
        if 0 < valor < 10:
            raise serializers.ValidationError('Usa 0 (sin alerta) o de 10 a 240 minutos.')
        return valor

    def validate_alertas_correos(self, valor):
        """Acepta correos separados por coma, punto y coma, espacios o saltos de línea; guarda "a, b"."""
        correos = []
        for c in re.split(r'[\s,;]+', valor.strip()):
            if not c:
                continue
            try:
                validate_email(c)
            except ErrorDjango:
                raise serializers.ValidationError(f'«{c}» no es un correo válido.')
            if c.lower() not in correos:
                correos.append(c.lower())
        if len(correos) > MAX_CORREOS:
            raise serializers.ValidationError(f'Como máximo {MAX_CORREOS} correos.')
        return ', '.join(correos)

    def validate(self, datos):
        config = self.instance
        inicio = datos.get('horario_inicio', config.horario_inicio if config else None)
        fin = datos.get('horario_fin', config.horario_fin if config else None)
        if inicio and fin and inicio >= fin:
            raise serializers.ValidationError({'horario_fin': 'El horario debe terminar después de empezar.'})
        return datos
