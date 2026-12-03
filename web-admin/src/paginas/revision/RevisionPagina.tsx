import 'leaflet/dist/leaflet.css'

import L from 'leaflet'
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  Loader2Icon,
  MapPinnedIcon,
  MapPinPlusIcon,
  RouteIcon,
  SearchIcon,
  TriangleAlertIcon,
  Undo2Icon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, Marker, TileLayer, Tooltip, useMap, ZoomControl } from 'react-leaflet'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'

import { AvatarEstado } from '@/components/EstadoChip'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { hora, hoyLaPaz, normalizar, sumarDias } from '@/lib/formato'
import { cn } from '@/lib/utils'
import { DialogoLugar } from '@/paginas/lugares/DialogoLugar'
import { duracion } from '@/paginas/tecnicos/recorrido/linea'
import { fechaCorta } from '@/paginas/tecnicos/recorrido/Calendario'

import {
  lunesDe,
  nombreSemana,
  useDeshacerJustificacion,
  useJustificar,
  useRevision,
  useRevisionTecnico,
  type FilaRanking,
  type ParadaFuera,
} from './datos'

const metros = (m: number) => (m >= 1000 ? `${(m / 1000).toLocaleString('es-BO', { maximumFractionDigits: 1 })} km` : `${m} m`)

export default function RevisionPagina() {
  const hoy = hoyLaPaz()
  const [params, setParams] = useSearchParams()
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(params.get('semana') ?? '') ? lunesDe(params.get('semana')!) : lunesDe(hoy)
  const hasta = sumarDias(desde, 6)
  const elegido = params.get('tecnico') ? Number(params.get('tecnico')) : null
  const consulta = useRevision(desde, hasta)

  const ir = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(cambios)) (v == null ? p.delete(k) : p.set(k, v))
    setParams(p, { replace: true })
  }
  const r = consulta.data
  const ranking = r?.ranking ?? []
  const totalPendientes = ranking.reduce((s, x) => s + x.pendientes, 0)
  const [buscar, setBuscar] = useState('')
  // El puesto sigue siendo el de la semana aunque se filtre
  const visibles = ranking
    .map((fila, i) => ({ fila, puesto: i + 1 }))
    .filter(({ fila }) => !buscar.trim() || normalizar([fila.tecnico.nombre, fila.tecnico.cargo, fila.tecnico.codigo].join(' ')).includes(normalizar(buscar.trim())))

  return (
    <div className="space-y-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Paradas fuera de lugares autorizados</h2>
          <p className="text-sm text-muted-foreground">
            Paradas de {r?.minimo_min ?? '…'} min o más donde no hay un cliente, oficina, almacén ni proveedor registrado.
          </p>
        </div>
        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <Button variant="outline" size="icon" className="size-10 shrink-0" onClick={() => ir({ semana: sumarDias(desde, -7) })} aria-label="Semana anterior">
            <ChevronLeftIcon />
          </Button>
          <div className="flex h-10 min-w-0 flex-1 items-center justify-center rounded-lg border bg-card px-3 text-sm font-medium tabular-nums sm:w-44 sm:flex-none">
            {desde === lunesDe(hoy) ? 'Esta semana' : nombreSemana(desde, hasta)}
          </div>
          <Button variant="outline" size="icon" className="size-10 shrink-0" onClick={() => ir({ semana: sumarDias(desde, 7) })} disabled={hasta >= hoy} aria-label="Semana siguiente">
            <ChevronRightIcon />
          </Button>
          {consulta.isFetching && <Loader2Icon className="ml-1 size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Actualizando" />}
        </div>
      </div>

      {consulta.isPending ? (
        <div className="flex h-80 items-center justify-center gap-2 rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" /> Revisando las paradas de la semana…
        </div>
      ) : consulta.isError ? (
        <div className="flex h-80 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm">
          <TriangleAlertIcon className="size-6 text-destructive" /> {consulta.error.message}
          <Button variant="outline" size="sm" onClick={() => consulta.refetch()}>Reintentar</Button>
        </div>
      ) : r!.lugares_ubicados === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border bg-card p-10 text-center">
          <MapPinnedIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">Primero carga los lugares autorizados</p>
          <p className="max-w-md text-sm text-muted-foreground">
            La revisión compara cada parada con los clientes, oficinas, almacenes y proveedores. Todavía no hay ninguno ubicado.
          </p>
          <Button asChild><Link to="/lugares"><MapPinnedIcon /> Ir a Lugares</Link></Button>
        </div>
      ) : ranking.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-10 text-center">
          <CheckCircle2Icon className="size-8 text-exito" />
          <p className="font-medium">Todas las paradas fueron en lugares autorizados</p>
          <p className="text-sm text-muted-foreground">{nombreSemana(desde, hasta)} · {r!.lugares_ubicados} lugares registrados.</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
          <section className={cn('rounded-xl border bg-card lg:block', elegido != null && 'hidden')} aria-label="Ranking de la semana">
            <div className="border-b px-4 py-3">
              <h3 className="font-semibold">Ranking de la semana</h3>
              <p className="text-xs text-muted-foreground">
                {totalPendientes ? `${totalPendientes} paradas por revisar` : 'Todo revisado'} · ordenado por tiempo sin justificar
              </p>
              {ranking.length > 5 && (
                <div className="relative mt-3">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar persona" aria-label="Buscar persona" className="h-9 pl-9" />
                </div>
              )}
            </div>
            <ol className="divide-y">
              {visibles.map(({ fila, puesto }) => (
                <FilaPersona key={fila.tecnico.id} fila={fila} puesto={puesto} maximo={Math.max(1, ranking[0].minutos_pendientes || ranking[0].minutos)}
                  elegida={fila.tecnico.id === elegido} alElegir={() => ir({ tecnico: String(fila.tecnico.id) })} />
              ))}
              {visibles.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted-foreground">Nadie coincide con «{buscar}».</li>}
            </ol>
          </section>

          {elegido != null ? (
            <Detalle key={`${elegido}-${desde}`} tecnicoId={elegido} desde={desde} hasta={hasta} alVolver={() => ir({ tecnico: null })} />
          ) : (
            <div className="hidden flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground lg:flex">
              <ClipboardCheckIcon className="size-8" />
              Elige a una persona para ver sus paradas, justificarlas o agregar el lugar.
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function FilaPersona({ fila, puesto, maximo, elegida, alElegir }: { fila: FilaRanking; puesto: number; maximo: number; elegida: boolean; alElegir(): void }) {
  const revisado = fila.pendientes === 0
  return (
    <li>
      <button
        type="button"
        onClick={alElegir}
        aria-current={elegida || undefined}
        className={cn('flex w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset', elegida ? 'bg-accent' : 'hover:bg-muted/60')}
      >
        <span className="w-5 text-right text-xs font-semibold text-muted-foreground tabular-nums">{puesto}</span>
        <AvatarEstado nombre={fila.tecnico.nombre} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{fila.tecnico.nombre}</span>
          <span className="block text-xs text-muted-foreground tabular-nums">
            {revisado ? (
              <span className="inline-flex items-center gap-1 text-exito"><CheckIcon className="size-3" /> Revisado · {fila.paradas} justificadas</span>
            ) : (
              <>{fila.pendientes} por revisar · {duracion(fila.minutos_pendientes)}</>
            )}
          </span>
          {/* Barra: tiempo sin justificar respecto del primero (un solo dato: sin leyenda) */}
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span className="block h-full rounded-full bg-aviso" style={{ width: `${Math.round((fila.minutos_pendientes / maximo) * 100)}%` }} />
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}

function Detalle({ tecnicoId, desde, hasta, alVolver }: { tecnicoId: number; desde: string; hasta: string; alVolver(): void }) {
  const consulta = useRevisionTecnico(tecnicoId, desde, hasta)
  const [activa, setActiva] = useState<number | null>(null)
  const [justificando, setJustificando] = useState<ParadaFuera | null>(null)
  const [agregando, setAgregando] = useState<ParadaFuera | null>(null)
  const deshacer = useDeshacerJustificacion()
  const d = consulta.data
  const paradas = useMemo(() => d?.paradas ?? [], [d])
  const lista = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (activa != null) lista.current?.querySelector(`[data-i="${activa}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [activa])

  return (
    <section className="min-w-0 space-y-4" aria-label="Paradas de la persona">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" className="-ml-2 lg:hidden" onClick={alVolver}><ArrowLeftIcon /> Ranking</Button>
        {d && (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <AvatarEstado nombre={d.tecnico.nombre} />
            <div className="min-w-0">
              <h3 className="truncate font-semibold">{d.tecnico.nombre}</h3>
              <p className="text-xs text-muted-foreground">
                {paradas.length} paradas fuera de lugar · {paradas.filter((p) => !p.justificada).length} por revisar
              </p>
            </div>
          </div>
        )}
      </div>

      {consulta.isPending ? (
        <div className="flex h-64 items-center justify-center gap-2 rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" /> Cargando…
        </div>
      ) : consulta.isError ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm">
          <TriangleAlertIcon className="size-6 text-destructive" /> {consulta.error.message}
        </div>
      ) : (
        <div className="grid gap-4 2xl:grid-cols-[1fr_1fr]">
          <div className="relative isolate h-72 overflow-hidden rounded-xl border bg-card lg:h-80 2xl:sticky 2xl:top-4 2xl:h-[calc(100dvh-14rem)] 2xl:min-h-[420px]">
            <MapaParadas paradas={paradas} activa={activa} alElegir={setActiva} />
          </div>
          <ol ref={lista} className="space-y-2">
            {paradas.map((p, i) => (
              <TarjetaParada
                key={p.inicio}
                indice={i}
                parada={p}
                tecnicoId={tecnicoId}
                activa={activa === i}
                alElegir={() => setActiva(i)}
                alJustificar={() => setJustificando(p)}
                alAgregar={() => setAgregando(p)}
                alDeshacer={() => p.justificada && deshacer.mutate(p.justificada.id, { onSuccess: () => toast('Justificación quitada') })}
              />
            ))}
          </ol>
        </div>
      )}

      <DialogoJustificar tecnicoId={tecnicoId} parada={justificando} alCerrar={() => setJustificando(null)} />
      <DialogoLugar
        abierto={agregando != null}
        alCambiar={(si) => !si && setAgregando(null)}
        semilla={agregando ? { lat: agregando.lat, lng: agregando.lng, etiqueta: `Parada ${hora(agregando.inicio)}` } : undefined}
      />
    </section>
  )
}

function TarjetaParada({ indice, parada: p, tecnicoId, activa, alElegir, alJustificar, alAgregar, alDeshacer }: {
  indice: number
  parada: ParadaFuera
  tecnicoId: number
  activa: boolean
  alElegir(): void
  alJustificar(): void
  alAgregar(): void
  alDeshacer(): void
}) {
  return (
    <li data-i={indice} className={cn('scroll-mt-4 rounded-xl border bg-card transition-shadow', activa && 'ring-2 ring-primary')}>
      <button type="button" onClick={alElegir} className="flex w-full items-start gap-3 p-4 pb-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-t-xl">
        <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white', p.justificada ? 'bg-muted-foreground/60' : 'bg-aviso')}>
          {indice + 1}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-medium first-letter:uppercase">
            {fechaCorta(p.fecha)} · <span className="tabular-nums">{hora(p.inicio)}–{hora(p.fin)}</span>{' '}
            <span className="font-semibold">({duracion(p.duracion_min)})</span>
          </span>
          <span className="block text-xs text-muted-foreground">
            {p.cercano ? `A ${metros(p.cercano.distancia_m)} de ${p.cercano.nombre}` : 'Ningún lugar registrado cerca'}
          </span>
          {p.justificada && (
            <span className="mt-1 flex items-start gap-1 text-xs text-exito">
              <CheckIcon className="mt-px size-3 shrink-0" />
              <span>Justificada{p.justificada.por ? ` por ${p.justificada.por}` : ''}{p.justificada.nota ? `: ${p.justificada.nota}` : ''}</span>
            </span>
          )}
        </span>
      </button>
      <div className="flex flex-wrap gap-1.5 px-4 pt-1 pb-3 sm:pl-14">
        {p.justificada ? (
          <Button variant="ghost" size="sm" onClick={alDeshacer}><Undo2Icon /> Deshacer</Button>
        ) : (
          <Button variant="outline" size="sm" onClick={alJustificar}><CheckIcon /> Justificada</Button>
        )}
        <Button variant="outline" size="sm" onClick={alAgregar}><MapPinPlusIcon /> Agregar lugar</Button>
        <Button variant="ghost" size="sm" asChild>
          <Link to={`/tecnicos/${tecnicoId}?fecha=${p.fecha}&hora=${encodeURIComponent(p.inicio)}`}><RouteIcon /> Ver recorrido</Link>
        </Button>
      </div>
    </li>
  )
}

const MOTIVOS = ['Compra de repuestos o material', 'Trámite de la empresa', 'Almuerzo', 'Cliente nuevo o visita técnica', 'Tráfico o bloqueo']

function DialogoJustificar({ tecnicoId, parada, alCerrar }: { tecnicoId: number; parada: ParadaFuera | null; alCerrar(): void }) {
  const justificar = useJustificar()
  const [nota, setNota] = useState('')
  useEffect(() => setNota(''), [parada])
  return (
    <Dialog open={parada != null} onOpenChange={(si) => !si && alCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Marcar como justificada</DialogTitle>
          <DialogDescription>
            {parada && `${fechaCorta(parada.fecha)} · ${hora(parada.inicio)}–${hora(parada.fin)} (${duracion(parada.duracion_min)}). Deja de contar en el ranking.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {MOTIVOS.map((m) => (
            <button key={m} type="button" onClick={() => setNota(m)} aria-pressed={nota === m}
              className={cn('rounded-full border px-3 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring', nota === m ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {m}
            </button>
          ))}
        </div>
        <textarea
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          maxLength={300}
          rows={3}
          placeholder="Motivo (opcional)"
          aria-label="Motivo"
          className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        />
        {justificar.isError && <p className="text-sm text-destructive" role="alert">{justificar.error.message}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={alCerrar}>Cancelar</Button>
          <Button
            disabled={justificar.isPending}
            onClick={() => parada && justificar.mutate({ tecnico: tecnicoId, parada, nota: nota.trim() }, {
              onSuccess: () => { toast.success('Parada justificada'); alCerrar() },
            })}
          >
            {justificar.isPending && <Loader2Icon className="animate-spin" />} Justificar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function icono(numero: number, justificada: boolean, activa: boolean) {
  const tam = activa ? 32 : 26
  return L.divIcon({
    className: '',
    html: `<div class="marcador-parada${activa ? ' marcador-activo' : ''}" style="${justificada ? 'background:#94a3b8' : 'background:#ea580c'}">${numero}</div>`,
    iconSize: [tam, tam],
    iconAnchor: [tam / 2, tam / 2],
  })
}

function MapaParadas({ paradas, activa, alElegir }: { paradas: ParadaFuera[]; activa: number | null; alElegir(i: number): void }) {
  return (
    <MapContainer center={[-16.5, -68.13]} zoom={12} className="size-full" zoomControl={false} zoomSnap={0.5}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' maxZoom={19} />
      <ZoomControl position="bottomright" />
      {paradas.map((p, i) => (
        <Marker key={p.inicio} position={[p.lat, p.lng]} icon={icono(i + 1, !!p.justificada, activa === i)} zIndexOffset={activa === i ? 1000 : 0}
          eventHandlers={{ click: () => alElegir(i) }}>
          <Tooltip direction="top" offset={[0, -12]}>{fechaCorta(p.fecha)} · {hora(p.inicio)} ({duracion(p.duracion_min)})</Tooltip>
        </Marker>
      ))}
      <EncuadreParadas paradas={paradas} activa={activa} />
    </MapContainer>
  )
}

function EncuadreParadas({ paradas, activa }: { paradas: ParadaFuera[]; activa: number | null }) {
  const mapa = useMap()
  const clave = paradas.map((p) => p.inicio).join()
  useEffect(() => {
    mapa.invalidateSize({ pan: false })
    if (paradas.length === 1) mapa.setView([paradas[0].lat, paradas[0].lng], 16)
    else if (paradas.length) mapa.fitBounds(L.latLngBounds(paradas.map((p) => [p.lat, p.lng] as L.LatLngTuple)), { padding: [40, 40], maxZoom: 16 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapa, clave])
  useEffect(() => {
    const p = activa != null ? paradas[activa] : null
    if (p) mapa.flyTo([p.lat, p.lng], Math.max(mapa.getZoom(), 16), { duration: 0.5 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapa, activa])
  useEffect(() => {
    const o = new ResizeObserver(() => mapa.invalidateSize({ pan: false }))
    o.observe(mapa.getContainer())
    return () => o.disconnect()
  }, [mapa])
  return null
}
