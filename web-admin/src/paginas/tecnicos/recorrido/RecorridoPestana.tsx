import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Loader2Icon,
  LocateFixedIcon,
  RouteIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { hora } from '@/lib/formato'

import { Calendario, fechaLarga } from './Calendario'
import { hoyLaPaz, sumarDias, useRecorrido, type Recorrido } from './datos'
import { construirLinea, construirPasos, distanciaTexto, duracion, posicionEn, type Evento, type Paso } from './linea'
import { LineaTiempo } from './LineaTiempo'
import { MapaRecorrido, puntosDelTramo, type Enfoque } from './MapaRecorrido'
import { Reproductor, type Velocidad } from './Reproductor'

/** `fechaInicial` / `horaInicial` (ms): para abrir un día con una parada ya elegida (desde Revisión). */
export function RecorridoPestana({ tecnicoId, fechaInicial, horaInicial }: { tecnicoId: number; fechaInicial?: string; horaInicial?: number }) {
  const hoy = hoyLaPaz()
  const [fecha, setFecha] = useState(fechaInicial && fechaInicial <= hoy ? fechaInicial : hoy)
  const consulta = useRecorrido(tecnicoId, fecha)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto">
          <Button variant="outline" size="icon" className="size-10 shrink-0" onClick={() => setFecha((f) => sumarDias(f, -1))} aria-label="Día anterior">
            <ChevronLeftIcon />
          </Button>
          <Calendario tecnicoId={tecnicoId} fecha={fecha} hoy={hoy} alElegir={setFecha} />
          <Button
            variant="outline"
            size="icon"
            className="size-10 shrink-0"
            onClick={() => setFecha((f) => sumarDias(f, 1))}
            disabled={fecha >= hoy}
            aria-label="Día siguiente"
          >
            <ChevronRightIcon />
          </Button>
          {fecha !== hoy && (
            <Button variant="ghost" size="sm" className="shrink-0 px-2" onClick={() => setFecha(hoy)}>Hoy</Button>
          )}
          {consulta.isFetching && <Loader2Icon className="ml-1 size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Actualizando" />}
        </div>
        {consulta.data && consulta.data.jornadas.length > 0 && <Resumen r={consulta.data} />}
      </div>

      {consulta.isPending ? (
        <div className="flex h-96 items-center justify-center gap-2 rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" /> Cargando recorrido…
        </div>
      ) : consulta.isError ? (
        <div className="flex h-96 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm">
          <TriangleAlertIcon className="size-6 text-destructive" />
          {consulta.error.message}
          <Button variant="outline" size="sm" onClick={() => consulta.refetch()}>Reintentar</Button>
        </div>
      ) : consulta.data.jornadas.length === 0 ? (
        <div className="flex h-72 flex-col items-center justify-center gap-2 rounded-xl border bg-card p-6 text-center">
          <RouteIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">Sin jornada el {fechaLarga(fecha)}</p>
          <p className="text-sm text-muted-foreground">Solo se registra la ubicación entre la entrada y la salida.</p>
        </div>
      ) : (
        <Vista key={`${tecnicoId}-${fecha}`} r={consulta.data} fecha={fecha} hora={fecha === fechaInicial ? horaInicial : undefined} />
      )}
    </div>
  )
}

function Resumen({ r }: { r: Recorrido }) {
  const primera = r.jornadas[0]
  const ultima = r.jornadas[r.jornadas.length - 1]
  const datos: [string, string][] = [
    ['Entrada', hora(primera.inicio)],
    ['Salida', ultima.fin ? hora(ultima.fin) : 'En curso'],
    ['En jornada', duracion(r.resumen.en_jornada_min)],
    ['Paradas', String(r.resumen.paradas)],
    ['Distancia', distanciaTexto(r.resumen.distancia_km * 1000)],
  ]
  return (
    <dl className="grid grid-cols-3 gap-x-6 gap-y-2 sm:flex sm:flex-wrap">
      {datos.map(([etiqueta, valor]) => (
        <div key={etiqueta}>
          <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
          <dd className="font-semibold tabular-nums">{valor}</dd>
        </div>
      ))}
    </dl>
  )
}

const ms = (iso: string) => new Date(iso).getTime()

function Vista({ r, fecha, hora: horaPedida }: { r: Recorrido; fecha: string; hora?: number }) {
  const eventos = useMemo(() => construirLinea(r), [r])
  const pasos = useMemo(() => construirPasos(eventos), [eventos])
  const desdeDia = r.puntos.length ? ms(r.puntos[0].hora) : 0
  const hastaDia = r.puntos.length ? ms(r.puntos[r.puntos.length - 1].hora) : 0

  // El tramo que llega a la parada k (de A a B), para mostrar la parada con su llegada
  const llegadaA = (k: number): Paso | null => {
    const antes = pasos[k - 1]
    return pasos[k]?.tipo === 'parada' && antes?.tipo === 'tramo' ? antes : null
  }

  function enfoqueDe(k: number): Enfoque | null {
    const p = pasos[k]
    if (!p) return null
    if (p.tipo === 'parada') {
      const e = eventos[p.eventos[0]]
      if (e.tipo !== 'parada') return null
      const llegada = llegadaA(k)
      const zona = llegada ? puntosDelTramo(r.puntos, llegada.inicio, llegada.fin) : []
      return zona.length
        ? { tipo: 'zona', puntos: [...zona, { lat: e.parada.lat, lng: e.parada.lng }] }
        : { tipo: 'punto', lat: e.parada.lat, lng: e.parada.lng }
    }
    const zona = puntosDelTramo(r.puntos, p.inicio, p.fin)
    return zona.length ? { tipo: 'zona', puntos: zona } : null
  }

  // Abierto desde Revisión: la parada de esa hora ya elegida
  const [inicial] = useState(() => {
    if (horaPedida == null) return null
    const k = pasos.findIndex((p) => p.tipo === 'parada' && p.inicio - 5 * 60_000 <= horaPedida && horaPedida <= p.fin)
    const e = k >= 0 ? eventos[pasos[k].eventos[0]] : null
    return e?.tipo === 'parada' ? { k, i: pasos[k].eventos[0], parada: e.parada, inicio: e.inicio } : null
  })
  const [activo, setActivo] = useState<number | null>(inicial?.i ?? null)
  const [pasoActivo, setPasoActivo] = useState<number | null>(inicial?.k ?? null)
  const [enfoque, setEnfoque] = useState<{ e: Enfoque; n: number }>({
    e: (inicial && enfoqueDe(inicial.k)) || { tipo: 'todo' },
    n: 0,
  })
  const [horaRepro, setHoraRepro] = useState<number | null>(inicial?.inicio ?? null)
  const [reproduciendo, setReproduciendo] = useState(false)
  const [velocidad, setVelocidad] = useState<Velocidad>(5)

  const paso: Paso | null = pasoActivo != null ? pasos[pasoActivo] ?? null : null
  // Una parada se muestra con el tramo que llega a ella (A → B), resaltado en el mapa
  const llegada = pasoActivo != null ? llegadaA(pasoActivo) : null
  const tramo = paso?.tipo === 'tramo' ? paso : llegada
  // Con un tramo elegido, el reproductor recorre solo ese tramo (y la parada, si se eligió la parada)
  const ventana = paso && tramo ? { inicio: tramo.inicio, fin: Math.max(tramo.fin, paso.fin) } : null
  const desde = ventana ? Math.max(ventana.inicio, desdeDia) : desdeDia
  const hasta = ventana ? Math.min(ventana.fin, hastaDia) : hastaDia

  const enfocar = (e: Enfoque) => setEnfoque((x) => ({ e, n: x.n + 1 }))
  const alCambiarHora = useCallback((t: number) => setHoraRepro(t), [])
  const alReproducir = useCallback((si: boolean) => {
    setReproduciendo(si)
    if (si) setHoraRepro((t) => (t != null && t >= desde && t <= hasta ? t : desde))
  }, [desde, hasta])

  function elegirPaso(k: number) {
    const p = pasos[k]
    if (!p) return
    setReproduciendo(false)
    setPasoActivo(k)
    setActivo(p.eventos[0])
    const e = enfoqueDe(k)
    if (e) enfocar(e)
    setHoraRepro(p.tipo === 'parada' ? p.inicio : null)
  }

  function elegir(i: number) {
    const k = pasos.findIndex((p) => p.eventos.includes(i))
    if (k >= 0) {
      elegirPaso(k)
      return
    }
    // Entrada, salida, almuerzo, en curso: se muestra dónde estaba a esa hora
    setReproduciendo(false)
    setPasoActivo(null)
    setActivo(i)
    const e: Evento = eventos[i]
    if (e.tipo === 'pausa') {
      const zona = r.puntos.filter((p) => {
        const t = ms(p.hora)
        return t >= e.inicio - 60_000 && t <= e.fin + 60_000
      })
      if (zona.length) enfocar({ tipo: 'zona', puntos: zona })
      setHoraRepro(e.inicio)
    } else if ('hora' in e) {
      const pos = posicionEn(r.puntos, e.hora)
      if (pos) enfocar({ tipo: 'punto', ...pos })
      setHoraRepro(Math.min(Math.max(e.hora, desdeDia), hastaDia))
    }
  }

  function verTodo() {
    setReproduciendo(false)
    setActivo(null)
    setPasoActivo(null)
    setHoraRepro(null)
    enfocar({ tipo: 'todo' })
  }

  function centrar() {
    const e = pasoActivo != null ? enfoqueDe(pasoActivo) : null
    enfocar(e ?? { tipo: 'todo' })
  }

  const paradaActiva = activo != null && eventos[activo]?.tipo === 'parada' ? (eventos[activo] as { numero: number }).numero : null
  const terminada = r.jornadas.every((j) => j.fin != null)
  const sinPuntos = r.puntos.length === 0

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      {/* En celular el mapa queda fijo arriba y la línea de tiempo pasa por debajo (como la Cronología) */}
      <div className="sticky top-0 z-10 -mx-4 lg:static lg:mx-0">
        <div className="relative isolate flex flex-col overflow-hidden border-y bg-card shadow-sm lg:rounded-xl lg:border lg:shadow-none">
          <div className="relative h-[42svh] min-h-64 lg:h-[min(600px,calc(100dvh-16rem))] lg:min-h-[420px]">
            {sinPuntos ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                <TriangleAlertIcon className="size-6 text-aviso" />
                <p className="font-medium">La jornada no tiene ubicaciones</p>
                <p className="max-w-sm text-sm text-muted-foreground">
                  El celular no envió datos (app cerrada, sin permisos o sin señal). Si tiene puntos guardados sin
                  conexión, aparecerán cuando los envíe.
                </p>
              </div>
            ) : (
              <>
                <MapaRecorrido
                  puntos={r.puntos}
                  paradas={r.paradas}
                  paradaActiva={paradaActiva}
                  posicion={horaRepro != null ? posicionEn(r.puntos, horaRepro) : null}
                  horaReproduccion={horaRepro}
                  enfoque={enfoque.e}
                  enfoqueN={enfoque.n}
                  terminada={terminada}
                  resaltado={tramo ? { inicio: tramo.inicio, fin: tramo.fin } : null}
                  alElegirParada={(n) => {
                    const k = pasos.findIndex((p) => p.tipo === 'parada' && p.numero === n)
                    if (k >= 0) elegirPaso(k)
                  }}
                />
                {paso && (
                  <BarraPaso
                    paso={paso}
                    llegada={llegada}
                    anterior={pasoActivo! > 0 ? () => elegirPaso(pasoActivo! - 1) : undefined}
                    siguiente={pasoActivo! < pasos.length - 1 ? () => elegirPaso(pasoActivo! + 1) : undefined}
                    alCerrar={verTodo}
                  />
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="absolute top-3 right-3 z-[1000] h-9 bg-card shadow-md"
                  onClick={centrar}
                  aria-label={paso ? 'Centrar el mapa en el tramo' : 'Centrar el mapa en el recorrido'}
                  title={paso ? 'Centrar en el tramo' : 'Centrar en todo el recorrido'}
                >
                  <LocateFixedIcon /> <span className="hidden sm:inline">Centrar</span>
                </Button>
              </>
            )}
          </div>
          {r.puntos.length > 1 && hasta > desde && (
            <Reproductor
              desde={desde}
              hasta={hasta}
              valor={horaRepro != null && horaRepro >= desde && horaRepro <= hasta ? horaRepro : desde}
              reproduciendo={reproduciendo}
              velocidad={velocidad}
              alCambiar={alCambiarHora}
              alReproducir={alReproducir}
              alVelocidad={setVelocidad}
            />
          )}
        </div>
      </div>

      <section
        className="-mx-4 flex min-h-0 flex-col rounded-t-2xl border-t bg-card lg:mx-0 lg:h-[calc(min(600px,calc(100dvh-16rem))+3.75rem)] lg:min-h-[480px] lg:overflow-hidden lg:rounded-xl lg:border"
        aria-label="Línea de tiempo"
      >
        <div className="flex items-start justify-between gap-3 border-b p-4">
          <div className="min-w-0">
            <h3 className="font-semibold">Línea de tiempo</h3>
            <p className="text-xs text-muted-foreground first-letter:uppercase">
              {fechaLarga(fecha)} · toca una parada o un tramo para verlo solo
            </p>
          </div>
          {(paso || activo != null) && (
            <Button variant="ghost" size="sm" className="shrink-0" onClick={verTodo}>Todo el día</Button>
          )}
        </div>
        <div className="min-h-0 flex-1 lg:overflow-y-auto">
          <LineaTiempo eventos={eventos} activo={activo} marcados={paso?.eventos} alElegir={elegir} />
        </div>
      </section>
    </div>
  )
}

/** Sobre el mapa: qué tramo se está viendo (A → B), con anterior/siguiente y volver a todo el día. */
function BarraPaso({ paso, llegada, anterior, siguiente, alCerrar }: { paso: Paso; llegada: Paso | null; anterior?: () => void; siguiente?: () => void; alCerrar(): void }) {
  const minutos = (paso.fin - paso.inicio) / 60_000
  const detalle = [
    `${hora(new Date(paso.inicio))}–${hora(new Date(paso.fin))}`,
    duracion(minutos),
    paso.tipo === 'tramo' && paso.metros >= 50 ? distanciaTexto(paso.metros) : null,
    paso.tipo === 'tramo' && paso.conHuecos ? 'con huecos sin GPS' : null,
    llegada && llegada.metros >= 50 ? `llegó en ${duracion((llegada.fin - llegada.inicio) / 60_000)} (${distanciaTexto(llegada.metros)})` : null,
  ].filter(Boolean)
  return (
    <div
      className="absolute top-3 left-3 z-[1000] flex max-w-[calc(100%-4.75rem)] items-center gap-1 rounded-xl border bg-card/95 p-1 shadow-md backdrop-blur sm:max-w-[calc(100%-9rem)]"
      role="status"
      aria-live="polite"
    >
      <Button variant="ghost" size="icon-sm" onClick={anterior} disabled={!anterior} aria-label="Tramo anterior">
        <ChevronLeftIcon />
      </Button>
      <div className="min-w-0 px-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-semibold">
          {paso.tipo === 'parada' && !llegada ? (
            paso.desde
          ) : (
            <>
              <span className="truncate">{llegada ? llegada.desde : paso.desde}</span>
              <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="a" />
              <span className="truncate">{paso.hasta}</span>
            </>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground tabular-nums">{detalle.join(' · ')}</p>
      </div>
      <Button variant="ghost" size="icon-sm" onClick={siguiente} disabled={!siguiente} aria-label="Tramo siguiente">
        <ChevronRightIcon />
      </Button>
      <Button variant="ghost" size="icon-sm" onClick={alCerrar} aria-label="Ver todo el día">
        <XIcon />
      </Button>
    </div>
  )
}
