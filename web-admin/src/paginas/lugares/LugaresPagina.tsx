import { DownloadIcon, Loader2Icon, LocateFixedIcon, MapPinnedIcon, PencilIcon, PlusIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

import { ciudades, filtrarLugares, ORDEN_TIPOS, TIPOS_LUGAR, UBICACION, useImportarLugares, useLugares, type Filtros, type Lugar } from './datos'
import { DialogoLugar } from './DialogoLugar'
import { MapaLugares } from './MapaLugares'

const VISTAS: { valor: Filtros['ubicacion']; etiqueta: string }[] = [
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: 'ok', etiqueta: 'Ubicados' },
  { valor: 'sin_datos', etiqueta: 'Sin ubicación' },
  { valor: 'pendiente', etiqueta: 'Ubicando' },
  { valor: 'inactivos', etiqueta: 'Desactivados' },
]

export default function LugaresPagina() {
  const consulta = useLugares()
  const importar = useImportarLugares()
  const [f, setF] = useState<Filtros>({ busqueda: '', tipo: 'todos', ciudad: 'todas', ubicacion: 'todos' })
  const [elegido, setElegido] = useState<number | null>(null)
  const [editando, setEditando] = useState<Lugar | null | 'nuevo'>(null)
  const [encuadreN, setEncuadreN] = useState(0)

  const todos = useMemo(() => consulta.data?.lugares ?? [], [consulta.data])
  const visibles = useMemo(() => filtrarLugares(todos, f), [todos, f])
  const listaCiudades = useMemo(() => ciudades(todos), [todos])
  const conteo = consulta.data?.conteo

  // Al filtrar, el mapa encuadra lo que quedó
  const claveFiltro = JSON.stringify(f)
  useEffect(() => setEncuadreN((n) => n + 1), [claveFiltro, consulta.isSuccess])

  const lista = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (elegido != null) lista.current?.querySelector(`[data-id="${elegido}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [elegido])

  function importarDeOdoo() {
    importar.mutate(undefined, {
      onSuccess: (r) =>
        toast.success(`Clientes de Odoo: ${r.creados} nuevos, ${r.actualizados} al día`, {
          description: `${r.ubicados} ubicados · ${r.por_ubicar} se están ubicando (enlaces de Google Maps) · ${r.sin_ubicacion} sin ubicación`,
        }),
      onError: (e) => toast.error('No se pudo leer Odoo', { description: e.message }),
    })
  }

  return (
    <div className="space-y-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Lugares autorizados</h2>
          <p className="text-sm text-muted-foreground">
            {conteo
              ? `${conteo.ubicados} ubicados${conteo.por_ubicar ? ` · ${conteo.por_ubicar} ubicándose` : ''}${conteo.sin_ubicacion ? ` · ${conteo.sin_ubicacion} sin ubicación` : ''}`
              : 'Cargando…'}
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <Button variant="outline" onClick={importarDeOdoo} disabled={importar.isPending}>
            {importar.isPending ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />} Importar de Odoo
          </Button>
          <Button onClick={() => setEditando('nuevo')}><PlusIcon /> Nuevo lugar</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={f.busqueda} onChange={(e) => setF({ ...f, busqueda: e.target.value })} placeholder="Buscar por nombre o dirección" className="h-9 pl-8" aria-label="Buscar lugar" />
        </div>
        <Select value={f.tipo} onValueChange={(v) => setF({ ...f, tipo: v as Filtros['tipo'] })}>
          <SelectTrigger className="h-9 min-w-0 flex-1 sm:w-52 sm:flex-none" aria-label="Tipo"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos los tipos</SelectItem>
            {ORDEN_TIPOS.map((t) => <SelectItem key={t} value={t}>{TIPOS_LUGAR[t].etiqueta}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={f.ciudad} onValueChange={(v) => setF({ ...f, ciudad: v })}>
          <SelectTrigger className="h-9 min-w-0 flex-1 sm:w-44 sm:flex-none" aria-label="Ciudad"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todas las ciudades</SelectItem>
            {listaCiudades.map(({ ciudad, cuantos }) => <SelectItem key={ciudad} value={ciudad}>{ciudad} ({cuantos})</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="-mx-4 flex w-[calc(100%+2rem)] gap-1 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:px-0" role="group" aria-label="Estado">
          {VISTAS.map((v) => (
            <button
              key={v.valor}
              type="button"
              aria-pressed={f.ubicacion === v.valor}
              onClick={() => setF({ ...f, ubicacion: v.valor })}
              className={cn(
                'h-9 shrink-0 rounded-lg px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring',
                f.ubicacion === v.valor ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {v.etiqueta}
            </button>
          ))}
        </div>
      </div>

      {consulta.isPending ? (
        <div className="flex h-96 items-center justify-center gap-2 rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" /> Cargando lugares…
        </div>
      ) : consulta.isError ? (
        <div className="flex h-96 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm">
          <TriangleAlertIcon className="size-6 text-destructive" /> {consulta.error.message}
          <Button variant="outline" size="sm" onClick={() => consulta.refetch()}>Reintentar</Button>
        </div>
      ) : todos.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-10 text-center">
          <MapPinnedIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">Todavía no hay lugares autorizados</p>
          <p className="max-w-md text-sm text-muted-foreground">
            Importa los clientes de mantenimiento e instalación de Odoo (todas las ciudades) y agrega a mano la oficina,
            el almacén y los proveedores. Sin lugares, la pantalla Revisión no tiene con qué comparar las paradas.
          </p>
          <Button onClick={importarDeOdoo} disabled={importar.isPending}>
            {importar.isPending ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />} Importar de Odoo
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(20rem,26rem)_1fr]">
          <div className="relative isolate order-first h-[40svh] min-h-64 overflow-hidden rounded-xl border bg-card lg:order-last lg:h-[calc(100dvh-15rem)] lg:min-h-[480px]">
            <MapaLugares lugares={visibles} elegido={elegido} encuadreN={encuadreN} alElegir={setElegido} />
            <Button
              variant="outline"
              size="sm"
              className="absolute top-3 right-3 z-[1000] h-9 bg-card shadow-md"
              onClick={() => { setElegido(null); setEncuadreN((n) => n + 1) }}
              aria-label="Centrar en los lugares visibles"
            >
              <LocateFixedIcon /> <span className="hidden sm:inline">Centrar</span>
            </Button>
            <Leyenda />
          </div>

          <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card lg:h-[calc(100dvh-15rem)] lg:min-h-[480px]" aria-label="Lista de lugares">
            <p className="border-b px-4 py-2.5 text-xs text-muted-foreground">
              {visibles.length === todos.length ? `${todos.length} lugares` : `${visibles.length} de ${todos.length} lugares`}
            </p>
            {visibles.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">Ningún lugar con estos filtros.</p>
            ) : (
              <ul ref={lista} className="min-h-0 flex-1 divide-y overflow-y-auto">
                {visibles.map((l) => (
                  <FilaLugar key={l.id} lugar={l} elegido={l.id === elegido} alElegir={() => setElegido(l.id)} alEditar={() => setEditando(l)} />
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      <DialogoLugar
        abierto={editando != null}
        alCambiar={(si) => !si && setEditando(null)}
        lugar={editando === 'nuevo' ? null : editando}
        alGuardar={(l) => setElegido(l.id)}
      />
    </div>
  )
}

function FilaLugar({ lugar: l, elegido, alElegir, alEditar }: { lugar: Lugar; elegido: boolean; alElegir(): void; alEditar(): void }) {
  const tipo = TIPOS_LUGAR[l.tipo]
  const Icono = tipo.icono
  return (
    <li data-id={l.id} className={cn('flex items-center gap-1 pr-2 transition-colors', elegido ? 'bg-accent' : 'hover:bg-muted/60')}>
      <button
        type="button"
        onClick={() => (l.lat != null ? alElegir() : alEditar())}
        aria-current={elegido || undefined}
        className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-white" style={{ background: tipo.color, opacity: l.activo ? 1 : 0.45 }}>
          <Icono className="size-4" aria-hidden />
        </span>
        <span className="min-w-0">
          <span className={cn('block truncate text-sm font-medium', !l.activo && 'text-muted-foreground line-through')}>{l.nombre}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[tipo.corta, l.ciudad, l.origen === 'odoo' ? 'Odoo' : null].filter(Boolean).join(' · ')}
          </span>
          {l.ubicacion !== 'ok' && (
            <span className={cn('mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium', l.ubicacion === 'sin_datos' ? 'bg-aviso/15 text-aviso' : 'bg-muted text-muted-foreground')}>
              {UBICACION[l.ubicacion]}{l.ubicacion === 'sin_datos' && ' · tócalo para ubicarlo'}
            </span>
          )}
        </span>
      </button>
      <Button variant="ghost" size="icon-sm" onClick={alEditar} aria-label={`Editar ${l.nombre}`}>
        <PencilIcon />
      </Button>
    </li>
  )
}

function Leyenda() {
  return (
    <ul className="absolute top-3 left-3 z-[1000] hidden max-w-[calc(100%-9rem)] flex-wrap gap-x-3 gap-y-1 rounded-lg border bg-card/95 px-3 py-2 text-xs shadow-sm backdrop-blur sm:flex" aria-label="Tipos de lugar">
      {ORDEN_TIPOS.map((t) => (
        <li key={t} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: TIPOS_LUGAR[t].color }} aria-hidden /> {TIPOS_LUGAR[t].corta}
        </li>
      ))}
    </ul>
  )
}
