import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import type { Admin } from '@/lib/api'
import { useSesion } from '@/lib/sesion'

/** GET /config */
export interface Configuracion {
  horario_inicio: string
  horario_fin: string
  /** Horas después del fin del horario en que se cierra sola la jornada sin salida marcada. */
  cierre_auto_horas: number
  almuerzo: { inicio: string; fin: string } | null
  /** true: el almuerzo es el hueco entre la salida y la entrada marcadas en Odoo; false: franja fija. */
  almuerzo_segun_marcaciones: boolean
  /** Máximo por persona y día: a cada una le tocan al azar entre 0 y este número. */
  verificaciones_por_dia: number
  verificacion_limite_min: number
  gps_distancia_m: number
  gps_intervalo_seg: number
  sin_conexion_min: number
  bateria_baja_pct: number
  alertas_correos: string
  /** Solo lectura: a quién llegan hoy (los de alertas_correos o los administradores). */
  alertas_destinatarios: string[]
  /** Solo lectura: hay servidor de correo (SMTP) en backend/.env. */
  correo_activo: boolean
  retencion_meses: number
  odoo_sync_min: number
  espejo_odoo_min: number
}

export type CambiosConfiguracion = Partial<Omit<Configuracion, 'alertas_destinatarios' | 'correo_activo'>>

export interface EstadoOdoo {
  url: string | null
  db: string | null
  usuario: string | null
  faltan: string[]
  ultima_sync_ok: string | null
  historial: { id: number; fecha: string; tipo: string; resultado: 'ok' | 'error'; registros: number; mensaje: string | null }[]
}

export function useConfiguracion() {
  const { api } = useSesion()
  return useQuery({ queryKey: ['config'], queryFn: ({ signal }) => api.get<Configuracion>('config', signal) })
}

export function useGuardarConfiguracion() {
  const { api } = useSesion()
  const consultas = useQueryClient()
  return useMutation({
    mutationFn: (cambios: CambiosConfiguracion) => api.put<Configuracion>('config', cambios),
    onSuccess: (config) => {
      consultas.setQueryData(['config'], config)
      toast.success('Cambios guardados')
    },
  })
}

export function useEstadoOdoo() {
  const { api } = useSesion()
  return useQuery({
    queryKey: ['odoo-estado'],
    queryFn: ({ signal }) => api.get<EstadoOdoo>('odoo/estado', signal),
    refetchInterval: 60_000,
  })
}

export function useProbarOdoo() {
  const { api } = useSesion()
  return useMutation({
    mutationFn: () => api.post<{ ok: boolean; version?: string; mensaje: string }>('odoo/probar'),
  })
}

/** Envía un correo de prueba a quienes reciben las alertas. */
export function useCorreoPrueba() {
  const { api } = useSesion()
  return useMutation({
    mutationFn: () => api.post<{ ok: boolean; destinatarios?: string[]; mensaje?: string }>('alertas/correo-prueba'),
  })
}

/** Trae ya la asistencia y los datos del personal (sin esperar al worker). */
export function useSincronizarOdoo() {
  const { api } = useSesion()
  const consultas = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<{ ok: boolean; jornadas?: number; empleados?: number; mensaje?: string }>('odoo/sincronizar'),
    onSuccess: () => {
      for (const clave of ['odoo-estado', 'tecnicos', 'mapa-en-vivo', 'dashboard']) {
        void consultas.invalidateQueries({ queryKey: [clave] })
      }
    },
  })
}

export function useGuardarCuenta() {
  const { api } = useSesion()
  return useMutation({
    mutationFn: (datos: Partial<Pick<Admin, 'nombre' | 'email'>> & { password_actual?: string }) =>
      api.put<Admin>('mi-cuenta', datos),
    onSuccess: (admin) => api.actualizarSesion({ admin }),
  })
}

export function useCambiarPassword() {
  const { api } = useSesion()
  return useMutation({
    mutationFn: (datos: { actual: string; nueva: string }) =>
      api.post<{ access: string; refresh: string }>('mi-cuenta/password', datos),
    // Esta sesión sigue con los tokens nuevos; las demás quedan cerradas
    onSuccess: (tokens) => api.actualizarSesion(tokens),
  })
}

/** Qué campos cambiaron respecto de los originales (para enviar solo eso). */
export function cambios<T extends object>(original: T, actual: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(actual).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(original[k as keyof T])),
  ) as Partial<T>
}

/** Correos escritos a mano → lista (separados por coma, punto y coma, espacios o saltos de línea). */
export function listaCorreos(texto: string): string[] {
  return texto.split(/[\s,;]+/).filter(Boolean)
}
