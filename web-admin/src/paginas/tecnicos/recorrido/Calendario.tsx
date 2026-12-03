import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, Loader2Icon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

import { useDiasConJornada } from './datos'

const DIAS_SEMANA = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

const nombreMes = (mes: string) =>
  new Intl.DateTimeFormat('es-BO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`))

export const fechaLarga = (fecha: string) =>
  new Intl.DateTimeFormat('es-BO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(`${fecha}T12:00:00Z`),
  )

/** "mar 10 nov" (para celular). */
export const fechaCorta = (fecha: string) =>
  new Intl.DateTimeFormat('es-BO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .format(new Date(`${fecha}T12:00:00Z`))
    .replace(/[.,]/g, '')

/** "2026-11" + 1 → "2026-12". */
export function sumarMeses(mes: string, n: number) {
  const d = new Date(`${mes}-01T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 7)
}

/** Las fechas de la grilla del mes (semanas de lunes a domingo); null = casilla vacía. */
export function grillaDelMes(mes: string): (string | null)[] {
  const primero = new Date(`${mes}-01T12:00:00Z`)
  const vacias = (primero.getUTCDay() + 6) % 7 // lunes = 0
  const dias = new Date(Date.UTC(primero.getUTCFullYear(), primero.getUTCMonth() + 1, 0)).getUTCDate()
  return [
    ...Array<null>(vacias).fill(null),
    ...Array.from({ length: dias }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`),
  ]
}

interface Props {
  tecnicoId: number
  fecha: string
  hoy: string
  alElegir(fecha: string): void
}

/**
 * Selector de día al estilo de "Cronología": los días con recorrido llevan un punto y los días sin
 * jornada se ven tachados (no hay nada que ver).
 */
export function Calendario({ tecnicoId, fecha, hoy, alElegir }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [mes, setMes] = useState(fecha.slice(0, 7))
  const consulta = useDiasConJornada(tecnicoId, mes, abierto)
  const conJornada = new Map((consulta.data?.dias ?? []).map((d) => [d.fecha, d.ubicaciones]))
  const cargado = consulta.isSuccess

  return (
    <Popover
      open={abierto}
      onOpenChange={(si) => {
        setAbierto(si)
        if (si) setMes(fecha.slice(0, 7))
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" className="h-10 min-w-0 flex-1 justify-start gap-2 px-3 font-medium sm:flex-none" aria-label={`Elegir día (${fechaLarga(fecha)})`}>
          <CalendarDaysIcon className="text-muted-foreground" />
          <span className="truncate first-letter:uppercase sm:hidden">{fecha === hoy ? 'Hoy' : fechaCorta(fecha)}</span>
          <span className="hidden truncate first-letter:uppercase sm:inline">{fecha === hoy ? `Hoy, ${fechaLarga(fecha).split(', ')[1] ?? ''}` : fechaLarga(fecha)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3">
        <div className="mb-2 flex items-center justify-between">
          <Button variant="ghost" size="icon-sm" onClick={() => setMes((m) => sumarMeses(m, -1))} aria-label="Mes anterior">
            <ChevronLeftIcon />
          </Button>
          <span className="flex items-center gap-2 text-sm font-semibold first-letter:uppercase" aria-live="polite">
            {nombreMes(mes)}
            {consulta.isFetching && <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" aria-label="Cargando" />}
          </span>
          <Button variant="ghost" size="icon-sm" onClick={() => setMes((m) => sumarMeses(m, 1))} disabled={mes >= hoy.slice(0, 7)} aria-label="Mes siguiente">
            <ChevronRightIcon />
          </Button>
        </div>

        <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label={nombreMes(mes)}>
          {DIAS_SEMANA.map((d, i) => (
            <span key={i} className="pb-1 text-xs font-medium text-muted-foreground" aria-hidden>{d}</span>
          ))}
          {grillaDelMes(mes).map((dia, i) => {
            if (!dia) return <span key={i} />
            const futuro = dia > hoy
            const ubicaciones = conJornada.get(dia)
            const tiene = ubicaciones != null
            // Hoy siempre se puede abrir (la jornada puede empezar más tarde)
            const sinJornada = cargado && !tiene && !futuro && dia !== hoy
            const elegido = dia === fecha
            return (
              <button
                key={dia}
                type="button"
                disabled={futuro || sinJornada}
                onClick={() => {
                  alElegir(dia)
                  setAbierto(false)
                }}
                aria-pressed={elegido}
                aria-label={`${fechaLarga(dia)}${tiene ? (ubicaciones ? ' · con recorrido' : ' · jornada sin ubicaciones') : sinJornada ? ' · sin jornada' : ''}`}
                className={cn(
                  'relative flex h-9 flex-col items-center justify-center rounded-lg text-sm tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  elegido ? 'bg-primary font-semibold text-primary-foreground' : 'hover:bg-muted',
                  !elegido && dia === hoy && 'ring-1 ring-primary/50',
                  tiene && !elegido && 'font-semibold',
                  futuro && 'text-muted-foreground/40 hover:bg-transparent',
                  sinJornada && 'text-muted-foreground/60 line-through decoration-muted-foreground/60 hover:bg-transparent',
                )}
              >
                {Number(dia.slice(8))}
                {tiene && (
                  <span
                    aria-hidden
                    className={cn(
                      'absolute bottom-1 size-1 rounded-full',
                      elegido ? 'bg-primary-foreground' : ubicaciones ? 'bg-petroleo' : 'bg-aviso',
                    )}
                  />
                )}
              </button>
            )
          })}
        </div>

        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-petroleo" /> Con recorrido</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-aviso" /> Sin ubicaciones</span>
          <span><span className="line-through">12</span> Sin jornada</span>
        </div>
        {consulta.isError && <p className="mt-2 text-xs text-destructive">No se pudieron cargar los días: {consulta.error.message}</p>}
      </PopoverContent>
    </Popover>
  )
}
