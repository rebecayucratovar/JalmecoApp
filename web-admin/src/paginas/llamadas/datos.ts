import { useQuery } from '@tanstack/react-query'

import { useSesion } from '@/lib/sesion'

export type Canal = 'telefono' | 'whatsapp' | 'voip'
export type EstadoGrabacion = 'recibida' | 'lista' | 'error' | 'borrada'

export interface Grabacion {
  id: number
  tecnico: { id: number; nombre: string; cargo: string | null }
  canal: Canal
  direccion: 'entrante' | 'saliente' | null
  numero: string | null
  inicio: string
  fin: string
  duracion_s: number
  /** Duración según el registro de llamadas (solo teléfono): sin el tono de espera. */
  duracion_llamada_s: number | null
  estado: EstadoGrabacion
  tamano: number
  equipo: string | null
  fuente: string | null
  recibida_en: string
  accesos: number
}

export interface ListaGrabaciones {
  desde: string
  hasta: string
  total: number
  pagina: number
  por_pagina: number
  puede_escuchar: boolean
  grabaciones: Grabacion[]
}

export interface Acceso {
  accion: 'escuchar' | 'descargar'
  por: string | null
  en: string
  ip: string | null
}

export const CANALES: Record<Canal, string> = { telefono: 'Teléfono', whatsapp: 'WhatsApp', voip: 'Otra app' }

/** 75 → "1:15"; 3725 → "1:02:05". */
export function duracionAudio(segundos: number): string {
  const s = Math.max(0, Math.round(segundos))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export interface Filtros {
  desde: string
  hasta: string
  /** Nombre de la persona o parte del número (lo busca el servidor). */
  buscar: string
  canal: Canal | null
  pagina: number
}

export function useGrabaciones(f: Filtros) {
  const { api } = useSesion()
  const q = new URLSearchParams({ desde: f.desde, hasta: f.hasta, pagina: String(f.pagina) })
  if (f.buscar.trim()) q.set('buscar', f.buscar.trim())
  if (f.canal) q.set('canal', f.canal)
  return useQuery({
    queryKey: ['grabaciones', f],
    queryFn: ({ signal }) => api.get<ListaGrabaciones>(`grabaciones?${q}`, signal),
    placeholderData: (anterior) => anterior,
    refetchInterval: 60_000, // llegan grabaciones nuevas y se procesan durante el día
  })
}

export function useAccesos(id: number | null) {
  const { api } = useSesion()
  return useQuery({
    queryKey: ['grabaciones', 'accesos', id],
    queryFn: ({ signal }) => api.get<{ accesos: Acceso[] }>(`grabaciones/${id}/accesos`, signal).then((r) => r.accesos),
    enabled: id != null,
  })
}
