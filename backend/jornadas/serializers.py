from rest_framework import serializers

from usuarios.serializers import RastreoSerializer
from verificaciones.serializers import UltimaVerificacionSerializer


class JornadaActualSerializer(serializers.Serializer):
    inicio = serializers.DateTimeField()
    # Horario laboral esperado, de Configuracion (ej. "08:00–18:00")
    horario = serializers.CharField(allow_null=True)


class FranjaHorariaSerializer(serializers.Serializer):
    inicio = serializers.TimeField(format='%H:%M')
    fin = serializers.TimeField(format='%H:%M')


class ResumenHoySerializer(serializers.Serializer):
    tiempo_jornada_min = serializers.IntegerField()
    distancia_km = serializers.FloatField()


class MiEstadoSerializer(serializers.Serializer):
    en_jornada = serializers.BooleanField()
    jornada = JornadaActualSerializer(allow_null=True)
    en_pausa_almuerzo = serializers.BooleanField()
    franja_almuerzo = FranjaHorariaSerializer(allow_null=True)
    resumen_hoy = ResumenHoySerializer()
    rastreo = RastreoSerializer()
    grabar_llamadas = serializers.BooleanField()
    verificaciones_programadas = serializers.ListField(child=serializers.DictField())
    verificacion_limite_seg = serializers.IntegerField()
    ultima_verificacion = UltimaVerificacionSerializer(allow_null=True)
