from django.contrib import admin

from .models import AccesoGrabacion, Grabacion


@admin.register(Grabacion)
class GrabacionAdmin(admin.ModelAdmin):
    list_display = ['inicio', 'tecnico', 'canal', 'direccion', 'numero', 'duracion_s', 'estado']
    list_filter = ['canal', 'estado']
    search_fields = ['tecnico__nombre', 'numero']
    # Solo lectura: el audio y su huella son la prueba; no se editan a mano
    readonly_fields = [f.name for f in Grabacion._meta.fields]

    def has_add_permission(self, request):
        return False


@admin.register(AccesoGrabacion)
class AccesoGrabacionAdmin(admin.ModelAdmin):
    list_display = ['en', 'grabacion', 'administrador', 'accion', 'ip']
    readonly_fields = [f.name for f in AccesoGrabacion._meta.fields]

    def has_add_permission(self, request):
        return False
