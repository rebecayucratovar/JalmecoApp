"""Rutas de la API, montadas bajo /api/v1/ (ver docs/contrato-api.md)."""
from django.urls import path

from alertas.views import AlertasView, AtenderAlertaView, AtenderTodasView, CorreoPruebaView, ResumenAlertasView
from core.inicio import DashboardView
from core.views import ConfiguracionView
from jornadas.views import MiEstadoView
from llamadas.views import GrabacionAccesosView, GrabacionAudioView, GrabacionesView, MisGrabacionesView
from lugares.views import (
    ImportarLugaresView, JustificacionView, JustificarView, LugaresView, LugarView, RevisionTecnicoView, RevisionView,
)
from odoo_sync.views import (
    ImportarOdooView, OdooEmpleadosView, OdooEstadoView, OdooProbarView, OdooSincronizarView,
)
from ubicaciones.views import DiasConJornadaView, MapaEnVivoView, MisUbicacionesView, RecorridoView
from usuarios.views import (
    LoginAdminView, LoginTecnicoView, MiDispositivoView, MiPerfilView, MiSeguimientoDetenidoView, RefreshView,
)
from usuarios.cuenta import MiCuentaView, MiPasswordView
from usuarios.panel import TecnicoPinView, TecnicosView, TecnicoView
from verificaciones.views import MiResponderVerificacionView, MiVerificacionPendienteView

urlpatterns = [
    # Autenticación
    path('auth/admin/login', LoginAdminView.as_view(), name='auth-admin-login'),
    path('auth/tecnico/login', LoginTecnicoView.as_view(), name='auth-tecnico-login'),
    path('auth/refresh', RefreshView.as_view(), name='auth-refresh'),

    # App móvil (rol técnico)
    path('mi/estado', MiEstadoView.as_view(), name='mi-estado'),
    path('mi/ubicaciones', MisUbicacionesView.as_view(), name='mi-ubicaciones'),
    path('mi/perfil', MiPerfilView.as_view(), name='mi-perfil'),
    path('mi/dispositivo', MiDispositivoView.as_view(), name='mi-dispositivo'),
    path('mi/seguimiento-detenido', MiSeguimientoDetenidoView.as_view(), name='mi-seguimiento-detenido'),
    path('mi/grabaciones', MisGrabacionesView.as_view(), name='mi-grabaciones'),
    path('mi/verificacion-pendiente', MiVerificacionPendienteView.as_view(), name='mi-verificacion-pendiente'),
    path('mi/verificaciones/<int:pk>/responder', MiResponderVerificacionView.as_view(),
         name='mi-verificacion-responder'),

    # Panel admin (rol administrador)
    path('dashboard', DashboardView.as_view(), name='dashboard'),
    path('mapa-en-vivo', MapaEnVivoView.as_view(), name='mapa-en-vivo'),
    path('tecnicos', TecnicosView.as_view(), name='tecnicos'),
    path('tecnicos/importar-odoo', ImportarOdooView.as_view(), name='tecnicos-importar-odoo'),
    path('tecnicos/<int:pk>', TecnicoView.as_view(), name='tecnico'),
    path('tecnicos/<int:pk>/pin', TecnicoPinView.as_view(), name='tecnico-pin'),
    path('tecnicos/<int:pk>/recorrido', RecorridoView.as_view(), name='tecnico-recorrido'),
    path('tecnicos/<int:pk>/dias', DiasConJornadaView.as_view(), name='tecnico-dias'),
    path('alertas', AlertasView.as_view(), name='alertas'),
    path('alertas/resumen', ResumenAlertasView.as_view(), name='alertas-resumen'),
    path('alertas/correo-prueba', CorreoPruebaView.as_view(), name='alertas-correo-prueba'),
    path('alertas/atender-todas', AtenderTodasView.as_view(), name='alertas-atender-todas'),
    path('alertas/<int:pk>/atender', AtenderAlertaView.as_view(), name='alerta-atender'),
    path('lugares', LugaresView.as_view(), name='lugares'),
    path('lugares/importar-odoo', ImportarLugaresView.as_view(), name='lugares-importar-odoo'),
    path('lugares/<int:pk>', LugarView.as_view(), name='lugar'),
    path('revision', RevisionView.as_view(), name='revision'),
    path('revision/tecnicos/<int:pk>', RevisionTecnicoView.as_view(), name='revision-tecnico'),
    path('revision/justificar', JustificarView.as_view(), name='revision-justificar'),
    path('revision/justificaciones/<int:pk>', JustificacionView.as_view(), name='revision-justificacion'),
    path('grabaciones', GrabacionesView.as_view(), name='grabaciones'),
    path('grabaciones/<int:pk>/audio', GrabacionAudioView.as_view(), name='grabacion-audio'),
    path('grabaciones/<int:pk>/accesos', GrabacionAccesosView.as_view(), name='grabacion-accesos'),
    path('config', ConfiguracionView.as_view(), name='config'),
    path('odoo/estado', OdooEstadoView.as_view(), name='odoo-estado'),
    path('odoo/probar', OdooProbarView.as_view(), name='odoo-probar'),
    path('odoo/sincronizar', OdooSincronizarView.as_view(), name='odoo-sincronizar'),
    path('odoo/empleados', OdooEmpleadosView.as_view(), name='odoo-empleados'),
    path('mi-cuenta', MiCuentaView.as_view(), name='mi-cuenta'),
    path('mi-cuenta/password', MiPasswordView.as_view(), name='mi-cuenta-password'),
]
