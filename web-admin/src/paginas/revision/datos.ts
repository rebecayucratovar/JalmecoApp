import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { sumarDias } from '@/lib/formato'
import { useSesion } from '@/lib/sesion'

export interface FilaRanking {
  tecnico: { id: number; nombre: string; cargo: string | null; codigo: string | null; activo: boolean }
  paradas: number
  minutos: number
  pendientes: number
  minutos_pendientes: number
}

export interface Revision {
  desde: string
  hasta: string
  minimo_min: number
  lugares_ubicados: number
  ranking: FilaRanking[]
}

export interface ParadaFuera {
  fecha: string
  inicio: string
  fin: string
  duracion_min: number
  lat: number
  lng: number
  cercano: { id: number; nombre: string; distancia_m: number } | null
  justificada: { id: number; nota: string; por: string | null; en: string } | null
}

export interface RevisionTecnico {
  desde: string
  hasta: string
  minimo_min: number
  tecnico: { id: number; nombre: string; cargo: string | null }
  paradas: ParadaFuera[]
}

/** Lunes de la semana de `fecha` ("AAAA-MM-DD"). */
export function lunesDe(fecha: string): string {
  const dia = new Date(`${fecha}T12:00:00Z`).getUTCDay() // 0 = domingo
  return sumarDias(fecha, -((dia + 6) % 7))
}

const formatoDia = new Intl.DateTimeFormat('es-BO', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** "24 – 30 nov" / "29 dic – 4 ene". */
export function nombreSemana(desde: string, hasta: string): string {
  const a = formatoDia.format(new Date(`${desde}T12:00:00Z`)).replace('.', '')
  const b = formatoDia.format(new Date(`${hasta}T12:00:00Z`)).replace('.', '')
  return desde.slice(5, 7) === hasta.slice(5, 7) ? `${a.split(' ')[0]} – ${b}` : `${a} – ${b}`
}

export function useRevision(desde: string, hasta: string) {
  const { api } = useSesion()
  return useQuery({
    queryKey: ['revision', desde, hasta],
    queryFn: ({ signal }) => api.get<Revision>(`revision?desde=${desde}&hasta=${hasta}`, signal),
    placeholderData: (anterior) => anterior,
  })
}

export function useRevisionTecnico(id: number | null, desde: string, hasta: string) {
  const { api } = useSesion()
  return useQuery({
    queryKey: ['revision', 'tecnico', id, desde, hasta],
    queryFn: ({ signal }) => api.get<RevisionTecnico>(`revision/tecnicos/${id}?desde=${desde}&hasta=${hasta}`, signal),
    enabled: id != null,
  })
}

function useRefrescar() {
  const consultas = useQueryClient()
  return () => {
    consultas.invalidateQueries({ queryKey: ['revision'] })
    consultas.invalidateQueries({ queryKey: ['recorrido'] })
  }
}

export function useJustificar() {
  const { api } = useSesion()
  const refrescar = useRefrescar()
  return useMutation({
    mutationFn: (d: { tecnico: number; parada: ParadaFuera; nota: string }) =>
      api.post('revision/justificar', { tecnico: d.tecnico, inicio: d.parada.inicio, fin: d.parada.fin, lat: d.parada.lat, lng: d.parada.lng, nota: d.nota }),
    onSuccess: refrescar,
  })
}

export function useDeshacerJustificacion() {
  const { api } = useSesion()
  const refrescar = useRefrescar()
  return useMutation({ mutationFn: (id: number) => api.delete(`revision/justificaciones/${id}`), onSuccess: refrescar })
}
