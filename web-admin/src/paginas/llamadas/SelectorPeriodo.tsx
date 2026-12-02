import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { sumarDias } from '@/lib/formato'
import { cn } from '@/lib/utils'
import { lunesDe, nombreSemana } from '@/paginas/revision/datos'
import { fechaCorta, grillaDelMes, sumarMeses } from '@/paginas/tecnicos/recorrido/Calendario'

const DIAS_SEMANA = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

/** Un día ("dia") o una semana de lunes a domingo ("semana", `fecha` = su lunes). */
export type Periodo = { tipo: 'dia' | 'semana'; fecha: string }

export function rangoDe(p: Periodo): { desde: string; hasta: string } {
  return p.tipo === 'dia' ? { desde: p.fecha, hasta: p.fecha } : { desde: p.fecha, hasta: sumarDias(p.fecha, 6) }
}

export function nombrePeriodo(p: Periodo, hoy: string): string {
  if (p.tipo === 'dia') return p.fecha === hoy ? 'Hoy' : p.fecha === sumarDias(hoy, -1) ? 'Ayer' : fechaCorta(p.fecha)
  return p.fecha === lunesDe(hoy) ? 'Esta semana' : nombreSemana(p.fecha, sumarDias(p.fecha, 6))
}

const nombreMes = (mes: string) =>
  new Intl.DateTimeFormat('es-BO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${mes}-15T12:00:00Z`))

/** ◀ [Hoy ▾] ▶ + atajos Hoy / Semana. El calendario permite elegir cualquier día. */
export function SelectorPeriodo({ periodo, hoy, alCambiar }: { periodo: Periodo; hoy: string; alCambiar(p: Periodo): void }) {
  const [abierto, setAbierto] = useState(false)
  const [mes, setMes] = useState(periodo.fecha.slice(0, 7))
  const paso = periodo.tipo === 'dia' ? 1 : 7
  const { hasta } = rangoDe(periodo)
  const elegido = (f: string) => (periodo.tipo === 'dia' ? f === periodo.fecha : f >= periodo.fecha && f <= hasta)

  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5 sm:w-auto sm:flex-nowrap">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-none">
        <Button variant="outline" size="icon" className="size-10 shrink-0" onClick={() => alCambiar({ ...periodo, fecha: sumarDias(periodo.fecha, -paso) })}
          aria-label={periodo.tipo === 'dia' ? 'Día anterior' : 'Semana anterior'}>
          <ChevronLeftIcon />
        </Button>
        <Popover open={abierto} onOpenChange={(a) => { setAbierto(a); if (a) setMes(periodo.fecha.slice(0, 7)) }}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="h-10 min-w-0 flex-1 justify-center gap-2 px-3 font-medium tabular-nums first-letter:uppercase sm:w-44 sm:flex-none">
              <CalendarDaysIcon className="text-muted-foreground" />
              <span className="truncate first-letter:uppercase">{nombrePeriodo(periodo, hoy)}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-3" align="center">
            <div className="mb-2 flex items-center justify-between">
              <Button variant="ghost" size="icon-sm" onClick={() => setMes(sumarMeses(mes, -1))} aria-label="Mes anterior"><ChevronLeftIcon /></Button>
              <span className="text-sm font-medium first-letter:uppercase">{nombreMes(mes)}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => setMes(sumarMeses(mes, 1))} disabled={mes >= hoy.slice(0, 7)} aria-label="Mes siguiente"><ChevronRightIcon /></Button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
              {DIAS_SEMANA.map((d, i) => <span key={i} className="py-1 text-muted-foreground">{d}</span>)}
              {grillaDelMes(mes).map((f, i) =>
                f == null ? <span key={i} /> : (
                  <button
                    key={f}
                    type="button"
                    disabled={f > hoy}
                    onClick={() => { alCambiar({ tipo: 'dia', fecha: f }); setAbierto(false) }}
                    aria-pressed={elegido(f)}
                    className={cn(
                      'h-8 rounded-md text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30',
                      elegido(f) ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
                      f === hoy && !elegido(f) && 'font-semibold text-primary',
                    )}
                  >
                    {Number(f.slice(8))}
                  </button>
                ),
              )}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="outline" size="sm" onClick={() => { alCambiar({ tipo: 'dia', fecha: hoy }); setAbierto(false) }}>Hoy</Button>
              <Button variant="outline" size="sm" onClick={() => { alCambiar({ tipo: 'semana', fecha: lunesDe(periodo.fecha) }); setAbierto(false) }}>
                Toda la semana
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        <Button variant="outline" size="icon" className="size-10 shrink-0" onClick={() => alCambiar({ ...periodo, fecha: sumarDias(periodo.fecha, paso) })}
          disabled={hasta >= hoy} aria-label={periodo.tipo === 'dia' ? 'Día siguiente' : 'Semana siguiente'}>
          <ChevronRightIcon />
        </Button>
      </div>
      <div className="flex rounded-lg border p-0.5" role="group" aria-label="Ver por">
        {(['dia', 'semana'] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={periodo.tipo === t}
            onClick={() => alCambiar(t === 'dia' ? { tipo: 'dia', fecha: hoy } : { tipo: 'semana', fecha: lunesDe(periodo.fecha) })}
            className={cn('h-8 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
              periodo.tipo === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
          >
            {t === 'dia' ? 'Día' : 'Semana'}
          </button>
        ))}
      </div>
    </div>
  )
}
