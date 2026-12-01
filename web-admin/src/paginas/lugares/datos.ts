import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BuildingIcon, FactoryIcon, MapPinIcon, StoreIcon, WarehouseIcon, WrenchIcon, type LucideIcon } from 'lucide-react'

import { normalizar } from '@/lib/formato'
import { useSesion } from '@/lib/sesion'

export type TipoLugar = 'cliente_mantenimiento' | 'cliente_instalacion' | 'oficina' | 'almacen' | 'proveedor' | 'otro'

/** Colores distinguibles entre sí (también con daltonismo) y del azul del recorrido. */
export const TIPOS_LUGAR: Record<TipoLugar, { etiqueta: string; corta: string; color: string; icono: LucideIcon }> = {
  cliente_mantenimiento: { etiqueta: 'Cliente de mantenimiento', corta: 'Mantenimiento', color: '#15803d', icono: WrenchIcon },
  cliente_instalacion: { etiqueta: 'Cliente de instalación', corta: 'Instalación', color: '#7c3aed', icono: BuildingIcon },
  oficina: { etiqueta: 'Oficina', corta: 'Oficina', color: '#1d4ed8', icono: MapPinIcon },
  almacen: { etiqueta: 'Almacén', corta: 'Almacén', color: '#b45309', icono: WarehouseIcon },
  proveedor: { etiqueta: 'Proveedor', corta: 'Proveedor', color: '#be185d', icono: StoreIcon },
  otro: { etiqueta: 'Otro', corta: 'Otro', color: '#475569', icono: FactoryIcon },
}

export const ORDEN_TIPOS = Object.keys(TIPOS_LUGAR) as TipoLugar[]

export type EstadoUbicacion = 'ok' | 'pendiente' | 'sin_datos'

export const UBICACION: Record<EstadoUbicacion, string> = {
  ok: 'Ubicado',
  pendiente: 'Ubicando…',
  sin_datos: 'Sin ubicación',
}

export interface Lugar {
  id: number
  nombre: string
  tipo: TipoLugar
  ciudad: string
  direccion: string
  lat: number | null
  lng: number | null
  radio_m: number
  activo: boolean
  ubicacion: EstadoUbicacion
  enlace_mapa: string
  origen: 'odoo' | 'manual'
  odoo_partner_id: number | null
  actualizado_en: string
}

export interface ListaLugares {
  conteo: { total: number; activos: number; ubicados: number; por_ubicar: number; sin_ubicacion: number }
  lugares: Lugar[]
}

export interface DatosLugar {
  nombre: string
  tipo: TipoLugar
  ciudad: string
  direccion: string
  radio_m: number
  activo: boolean
  /** "lat, lng" o un enlace de Google Maps (el backend lo resuelve). */
  enlace?: string
  lat?: number | null
  lng?: number | null
}

export function useLugares() {
  const { api } = useSesion()
  return useQuery({
    queryKey: ['lugares'],
    queryFn: ({ signal }) => api.get<ListaLugares>('lugares', signal),
    staleTime: 30_000,
  })
}

function useRefrescar() {
  const consultas = useQueryClient()
  return () => {
    consultas.invalidateQueries({ queryKey: ['lugares'] })
    consultas.invalidateQueries({ queryKey: ['revision'] })
    consultas.invalidateQueries({ queryKey: ['recorrido'] })
  }
}

export function useGuardarLugar(id: number | null) {
  const { api } = useSesion()
  const refrescar = useRefrescar()
  return useMutation({
    mutationFn: (datos: Partial<DatosLugar>) => (id == null ? api.post<Lugar>('lugares', datos) : api.patch<Lugar>(`lugares/${id}`, datos)),
    onSuccess: refrescar,
  })
}

export function useBorrarLugar() {
  const { api } = useSesion()
  const refrescar = useRefrescar()
  return useMutation({ mutationFn: (id: number) => api.delete(`lugares/${id}`), onSuccess: refrescar })
}

export interface ResumenImportacion {
  creados: number
  actualizados: number
  ubicados: number
  por_ubicar: number
  sin_ubicacion: number
}

export function useImportarLugares() {
  const { api } = useSesion()
  const refrescar = useRefrescar()
  return useMutation({ mutationFn: () => api.post<ResumenImportacion>('lugares/importar-odoo'), onSuccess: refrescar })
}

export interface Filtros {
  busqueda: string
  tipo: TipoLugar | 'todos'
  ciudad: string
  ubicacion: EstadoUbicacion | 'todos' | 'inactivos'
}

export function filtrarLugares(lugares: Lugar[], f: Filtros): Lugar[] {
  const q = normalizar(f.busqueda.trim())
  return lugares.filter((l) => {
    if (f.ubicacion === 'inactivos' ? l.activo : !l.activo) return false
    if (f.ubicacion !== 'todos' && f.ubicacion !== 'inactivos' && l.ubicacion !== f.ubicacion) return false
    if (f.tipo !== 'todos' && l.tipo !== f.tipo) return false
    if (f.ciudad !== 'todas' && (l.ciudad || 'Sin ciudad') !== f.ciudad) return false
    return !q || normalizar(`${l.nombre} ${l.direccion} ${l.ciudad}`).includes(q)
  })
}

/** Ciudades presentes, las que más lugares tienen primero. */
export function ciudades(lugares: Lugar[]): { ciudad: string; cuantos: number }[] {
  const cuenta = new Map<string, number>()
  for (const l of lugares) cuenta.set(l.ciudad || 'Sin ciudad', (cuenta.get(l.ciudad || 'Sin ciudad') ?? 0) + 1)
  return [...cuenta].map(([ciudad, cuantos]) => ({ ciudad, cuantos })).sort((a, b) => b.cuantos - a.cuantos || a.ciudad.localeCompare(b.ciudad))
}

/** Coordenadas pegadas o dentro de un enlace largo de Google Maps (los cortos los resuelve el backend). */
export function coordenadasDeTexto(texto: string): { lat: number; lng: number } | null {
  const patrones = [
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i,
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /(-?\d{1,2}\.\d+)\s*[,;]\s*(-?\d{1,3}\.\d+)/,
  ]
  for (const p of patrones) {
    const m = texto.match(p)
    if (m) {
      const lat = Number(m[1])
      const lng = Number(m[2])
      if (lat >= -23 && lat <= -9.5 && lng >= -70 && lng <= -57.3) return { lat, lng }
    }
  }
  return null
}
