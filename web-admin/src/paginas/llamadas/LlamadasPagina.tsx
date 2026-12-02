import { useQueryClient } from '@tanstack/react-query'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeIcon,
  Loader2Icon,
  LockIcon,
  MessageCircleIcon,
  PauseIcon,
  PhoneIcon,
  PhoneIncomingIcon,
  PhoneOutgoingIcon,
  PlayIcon,
  SearchIcon,
  SmartphoneIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fechaHora, hora, hoyLaPaz } from '@/lib/formato'
import { useSesion } from '@/lib/sesion'
import { cn } from '@/lib/utils'
import { lunesDe } from '@/paginas/revision/datos'
import { formatoCelular } from '@/paginas/tecnicos/datos'
import { fechaCorta } from '@/paginas/tecnicos/recorrido/Calendario'

import { CANALES, duracionAudio, useAccesos, useGrabaciones, type Canal, type Grabacion } from './datos'
import { nombrePeriodo, rangoDe, SelectorPeriodo, type Periodo } from './SelectorPeriodo'

const ICONO_CANAL = { telefono: PhoneIcon, whatsapp: MessageCircleIcon, voip: SmartphoneIcon }
const COLOR_CANAL = { telefono: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300', whatsapp: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300', voip: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' }
const FECHA = /^\d{4}-\d{2}-\d{2}$/

/** Columnas de la tabla (desde sm); en celular cada llamada es una tarjeta. */
const COLUMNAS = 'sm:grid sm:grid-cols-[2.5rem_minmax(9rem,1.3fr)_minmax(10rem,1.4fr)_minmax(7rem,0.9fr)_4rem_5.5rem] sm:items-center sm:gap-3'

export default function LlamadasPagina() {
  const hoy = hoyLaPaz()
  const [params, setParams] = useSearchParams()
  const periodo: Periodo = FECHA.test(params.get('dia') ?? '')
    ? { tipo: 'dia', fecha: params.get('dia')! }
    : { tipo: 'semana', fecha: FECHA.test(params.get('semana') ?? '') ? lunesDe(params.get('semana')!) : lunesDe(hoy) }
  const { desde, hasta } = rangoDe(periodo)
  const buscar = params.get('buscar') ?? ''
  const canal = (params.get('canal') as Canal | null) || null
  const pagina = Math.max(1, Number(params.get('pagina')) || 1)
  const consulta = useGrabaciones({ desde, hasta, buscar, canal, pagina })
  const [texto, setTexto] = useState(buscar)
  const [sonando, setSonando] = useState<number | null>(null)
  const [accesosDe, setAccesosDe] = useState<Grabacion | null>(null)

  const ir = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(cambios)) (v == null || v === '' ? p.delete(k) : p.set(k, v))
    if (!('pagina' in cambios)) p.delete('pagina')
    setParams(p, { replace: true })
    setSonando(null)
  }
  const cambiarPeriodo = (p: Periodo) => ir(p.tipo === 'dia' ? { dia: p.fecha, semana: null } : { semana: p.fecha, dia: null })

  // El buscador consulta al servidor al dejar de escribir
  useEffect(() => {
    if (texto === buscar) return
    const t = setTimeout(() => ir({ buscar: texto.trim() || null }), 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texto])

  const r = consulta.data
  const paginas = r ? Math.max(1, Math.ceil(r.total / r.por_pagina)) : 1
  const filtrando = buscar !== '' || canal != null

  return (
    <div className="space-y-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Llamadas de trabajo</h2>
          <p className="text-sm text-muted-foreground">
            Grabadas solo en jornada, con el volumen ajustado. Cada vez que alguien escucha o descarga queda registrado.
          </p>
        </div>
        <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
          <SelectorPeriodo periodo={periodo} hoy={hoy} alCambiar={cambiarPeriodo} />
          {consulta.isFetching && <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="Actualizando" />}
        </div>
      </div>

      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <div className="relative sm:w-80">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Buscar trabajador o número"
            aria-label="Buscar trabajador o número"
            className="h-10 pr-9 pl-9"
          />
          {texto && (
            <button type="button" onClick={() => { setTexto(''); ir({ buscar: null }) }} aria-label="Borrar búsqueda"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted">
              <XIcon className="size-4" />
            </button>
          )}
        </div>
        <Select value={canal ?? 'todos'} onValueChange={(v) => ir({ canal: v === 'todos' ? null : v })}>
          <SelectTrigger className="h-10 w-full sm:w-44" aria-label="Canal"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todos los canales</SelectItem>
            {(Object.keys(CANALES) as Canal[]).map((c) => <SelectItem key={c} value={c}>{CANALES[c]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {r && !r.puede_escuchar && (
        <Alert>
          <LockIcon />
          <AlertDescription>
            Puedes ver la lista, pero escuchar o descargar requiere el permiso «Puede escuchar grabaciones». Lo da quien
            administra el sistema.
          </AlertDescription>
        </Alert>
      )}

      {consulta.isPending ? (
        <div className="flex h-72 items-center justify-center gap-2 rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" /> Cargando llamadas…
        </div>
      ) : consulta.isError ? (
        <div className="flex h-72 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm">
          <TriangleAlertIcon className="size-6 text-destructive" /> {consulta.error.message}
          <Button variant="outline" size="sm" onClick={() => consulta.refetch()}>Reintentar</Button>
        </div>
      ) : r!.grabaciones.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-10 text-center">
          <PhoneIcon className="size-8 text-muted-foreground" />
          {filtrando ? (
            <>
              <p className="font-medium">Ninguna llamada coincide</p>
              <p className="text-sm text-muted-foreground">
                {nombrePeriodo(periodo, hoy)}{buscar && ` · «${buscar}»`}{canal && ` · ${CANALES[canal]}`}
              </p>
              <Button variant="outline" size="sm" onClick={() => { setTexto(''); ir({ buscar: null, canal: null }) }}>Quitar filtros</Button>
            </>
          ) : (
            <>
              <p className="font-medium first-letter:uppercase">Sin llamadas grabadas · {nombrePeriodo(periodo, hoy)}</p>
              <p className="max-w-md text-sm text-muted-foreground">
                La grabación se activa por persona en <Link to="/tecnicos" className="font-medium text-primary underline-offset-4 hover:underline">Técnicos</Link> →
                Editar datos → «Grabar llamadas de trabajo». Luego la app le pide los permisos.
              </p>
            </>
          )}
        </div>
      ) : (
        <section className="min-w-0 overflow-hidden rounded-xl border bg-card" aria-label="Llamadas">
          <div className="flex items-center justify-between border-b px-4 py-3 text-sm">
            <span className="font-medium">{r!.total} {r!.total === 1 ? 'llamada' : 'llamadas'}</span>
            {paginas > 1 && (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="icon-sm" disabled={pagina <= 1} onClick={() => ir({ pagina: String(pagina - 1) })} aria-label="Página anterior"><ChevronLeftIcon /></Button>
                <span className="tabular-nums text-muted-foreground">{pagina} de {paginas}</span>
                <Button variant="ghost" size="icon-sm" disabled={pagina >= paginas} onClick={() => ir({ pagina: String(pagina + 1) })} aria-label="Página siguiente"><ChevronRightIcon /></Button>
              </div>
            )}
          </div>
          <div className={cn('hidden border-b px-4 py-2 text-xs font-medium text-muted-foreground', COLUMNAS)} aria-hidden>
            <span />
            <span>Trabajador</span>
            <span>Llamada</span>
            <span>Fecha y hora</span>
            <span>Duración</span>
            <span className="text-right">Escuchas</span>
          </div>
          <ul className="divide-y">
            {r!.grabaciones.map((g) => (
              <FilaLlamada
                key={g.id}
                g={g}
                verDia={periodo.tipo === 'semana'}
                puedeEscuchar={r!.puede_escuchar}
                sonando={sonando === g.id}
                alSonar={(si) => setSonando(si ? g.id : null)}
                alVerAccesos={() => setAccesosDe(g)}
              />
            ))}
          </ul>
        </section>
      )}

      <DialogoAccesos grabacion={accesosDe} alCerrar={() => setAccesosDe(null)} />
    </div>
  )
}

/** "Llamó a +591 712 34567" / "Recibió llamada de …" / "Llamada de WhatsApp" (WhatsApp no informa la dirección). */
function descripcion(g: Grabacion): { icono: typeof PhoneIcon; texto: string } {
  const numero = g.numero ? formatoCelular(g.numero) : null
  if (g.direccion === 'saliente') return { icono: PhoneOutgoingIcon, texto: `Llamó a ${numero ?? 'un número no disponible'}` }
  if (g.direccion === 'entrante') return { icono: PhoneIncomingIcon, texto: `Recibió llamada de ${numero ?? 'un número no disponible'}` }
  return { icono: ICONO_CANAL[g.canal], texto: g.canal === 'whatsapp' ? 'Llamada por WhatsApp' : 'Llamada por otra app' }
}

function FilaLlamada({ g, verDia, puedeEscuchar, sonando, alSonar, alVerAccesos }: {
  g: Grabacion
  verDia: boolean
  puedeEscuchar: boolean
  sonando: boolean
  alSonar(si: boolean): void
  alVerAccesos(): void
}) {
  const { api } = useSesion()
  const consultas = useQueryClient()
  const [cargando, setCargando] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const Icono = ICONO_CANAL[g.canal]
  const llamada = descripcion(g)
  const Direccion = llamada.icono
  const borrada = g.estado === 'borrada'
  const duracion = g.duracion_llamada_s ?? g.duracion_s
  const fecha = `${verDia ? `${fechaCorta(g.inicio.slice(0, 10))} · ` : ''}${hora(g.inicio)}`

  // El audio se pide recién al tocar ▶ (y cada vez queda registrado); se libera al cerrar
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  useEffect(() => {
    if (!sonando) audio.current?.pause()
  }, [sonando])

  async function pedir(descargar: boolean): Promise<string | null> {
    setCargando(true)
    try {
      const blob = await api.archivo(`grabaciones/${g.id}/audio${descargar ? '?descargar=1' : ''}`)
      void consultas.invalidateQueries({ queryKey: ['grabaciones'] }) // el acceso quedó registrado
      return URL.createObjectURL(blob)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo cargar el audio')
      return null
    } finally {
      setCargando(false)
    }
  }

  async function alternar() {
    if (sonando) return alSonar(false)
    if (!url) {
      const nueva = await pedir(false)
      if (!nueva) return
      setUrl(nueva)
    } else {
      void audio.current?.play()
    }
    alSonar(true)
  }

  async function descargar() {
    const enlace = await pedir(true)
    if (!enlace) return
    const a = document.createElement('a')
    a.href = enlace
    a.download = `llamada_${g.inicio.slice(0, 16).replace(/[-:T]/g, '')}_${g.tecnico.nombre.split(' ')[0].toLowerCase()}.m4a`
    a.click()
    setTimeout(() => URL.revokeObjectURL(enlace), 10_000)
  }

  return (
    <li className="px-4 py-3">
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', COLUMNAS)}>
        <Button
          variant={sonando ? 'default' : 'outline'}
          size="icon"
          className="size-10 shrink-0 rounded-full"
          onClick={alternar}
          disabled={!puedeEscuchar || borrada || cargando}
          aria-label={sonando ? 'Pausar' : 'Escuchar'}
          title={borrada ? 'El audio se borró por la retención' : !puedeEscuchar ? 'Necesitas el permiso para escuchar' : undefined}
        >
          {cargando ? <Loader2Icon className="animate-spin" /> : sonando ? <PauseIcon /> : <PlayIcon />}
        </Button>
        {/* Trabajador */}
        <div className="min-w-0 flex-1 sm:flex-none">
          <p className="truncate font-medium">{g.tecnico.nombre}</p>
          <p className="truncate text-xs text-muted-foreground">{g.tecnico.cargo ?? '—'}</p>
        </div>
        {/* Llamada: quién llamó a quién */}
        <div className="order-last w-full min-w-0 pl-[3.25rem] sm:order-none sm:w-auto sm:pl-0">
          <p className="flex min-w-0 items-center gap-1.5 text-sm">
            <Direccion className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate">{llamada.texto}</span>
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium', COLOR_CANAL[g.canal])}>
              <Icono className="size-3" aria-hidden /> {CANALES[g.canal]}
            </span>
            {g.estado === 'recibida' && <span className="text-muted-foreground">Ajustando volumen…</span>}
            {g.estado === 'error' && <span className="text-aviso" title="Se escucha el audio original">Volumen sin ajustar</span>}
            {borrada && <span className="text-muted-foreground">Audio borrado (retención)</span>}
            <span className="text-muted-foreground tabular-nums sm:hidden">{fecha} · {duracionAudio(duracion)}</span>
          </div>
        </div>
        <span className="hidden text-sm tabular-nums first-letter:uppercase sm:block">{fecha}</span>
        <span className="hidden text-sm tabular-nums sm:block">{duracionAudio(duracion)}</span>
        <div className="ml-auto flex shrink-0 items-center justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={alVerAccesos} className="px-2 text-muted-foreground" title="Quién la escuchó">
            <EyeIcon /> <span className="tabular-nums">{g.accesos}</span>
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={descargar} disabled={!puedeEscuchar || borrada || cargando} aria-label="Descargar">
            <DownloadIcon />
          </Button>
        </div>
      </div>
      {url && (
        <audio
          ref={audio}
          src={url}
          controls
          autoPlay
          className={cn('mt-3 h-10 w-full', !sonando && 'hidden')}
          onPlay={() => alSonar(true)}
          onEnded={() => alSonar(false)}
        />
      )}
    </li>
  )
}

function DialogoAccesos({ grabacion, alCerrar }: { grabacion: Grabacion | null; alCerrar(): void }) {
  const consulta = useAccesos(grabacion?.id ?? null)
  return (
    <Dialog open={grabacion != null} onOpenChange={(a) => !a && alCerrar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Quién la escuchó</DialogTitle>
          <DialogDescription>
            {grabacion && `${grabacion.tecnico.nombre} · ${fechaHora(grabacion.inicio)}`}
          </DialogDescription>
        </DialogHeader>
        {consulta.isPending ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2Icon className="size-4 animate-spin" /> Cargando…</p>
        ) : consulta.isError ? (
          <p className="text-sm text-destructive">{consulta.error.message}</p>
        ) : consulta.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nadie la escuchó ni la descargó todavía.</p>
        ) : (
          <ul className="divide-y text-sm">
            {consulta.data.map((a, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-medium">{a.por ?? 'Administrador borrado'}</span>{' '}
                  <span className="text-muted-foreground">{a.accion === 'descargar' ? 'la descargó' : 'la escuchó'}</span>
                </span>
                <span className="text-muted-foreground tabular-nums">{fechaHora(a.en)}</span>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
