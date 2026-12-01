from django.contrib import admin

from .models import Lugar, ParadaRevisada


@admin.register(Lugar)
class LugarAdmin(admin.ModelAdmin):
    list_display = ('nombre', 'tipo', 'ciudad', 'ubicacion', 'radio_m', 'activo', 'odoo_partner_id')
    list_filter = ('tipo', 'ciudad', 'ubicacion', 'activo')
    search_fields = ('nombre', 'direccion')


@admin.register(ParadaRevisada)
class ParadaRevisadaAdmin(admin.ModelAdmin):
    list_display = ('tecnico', 'inicio', 'fin', 'nota', 'revisada_por')
