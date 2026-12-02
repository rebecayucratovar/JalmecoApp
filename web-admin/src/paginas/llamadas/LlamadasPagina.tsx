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
  SmartphoneIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fechaHora, hora, hoyLaPaz, sumarDias } from '@/lib/formato'
import { useSesion } from '@/lib/sesion'
import { cn } from '@/lib/utils'
import { lunesDe, nombreSemana } from '@/paginas/revision/datos'
import { formatoCelular, useTecnicos } from '@/paginas/tecnicos/datos'
import { fechaCorta } from '@/paginas/tecnicos/recorrido/Calendario'

import { CANALES, duracionAudio, useAccesos, useGrabaciones, type Canal, type Grabacion } from './datos'

const ICONO_CANAL = { telefono: PhoneIcon, whatsapp: MessageCircleIcon, voip: SmartphoneIcon }
const COLOR_CANAL = { telefono: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300', whatsapp: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300', voip: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' }

export default function LlamadasPagina() {
  const hoy = hoyLaPaz()
  const [params, setParams] = useSearchParams()
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(params.get('semana') ?? '') ? lunesDe(params.get('semana')!) : lunesDe(hoy)
  const hasta = sumarDias(desde, 6)
  const tecnico = params.get('tecnico') ? Number(params.get('tecnico')) : null
  const canal = (params.get('canal') as Canal | null) || null
  const pagina = Math.max(1, Number(params.get('pagina')) || 1)
  const consulta = useGrabaciones({ desde, hasta, tecnico, canal, pagina })
  const tecnicos = useTecnicos()
  const [sonando, setSonando] = useState<number | null>(null)
  const [accesosDe, setAccesosDe] = useState<Grabacion | null>(null)

  const ir = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(cambios)) (v == null ? p.delete(k) : p.set(k, v))
    if (!('pagina' in cambios)) p.delete('pagina')
    setParams(p, { replace: true })
    setSonando(null)
  }
  const r = consulta.data
  const paginas = r ? Math.max(1, Math.ceil(r.total / r.por_pagina)) : 1
  const conGrabacion = (tecnicos.data ?? []).filter((t) => t.grabar_llamadas || t.id === tecnico)

  return (
    <div className="space-y-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Llamadas de trabajo</h2>
          <p className="text-sm text-muted-foreground">
            Grabadas solo en jornada, con el volumen ajustado. Cada vez que alguien escucha o descarga queda registrado.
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

      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <Select value={tecnico != null ? String(tecnico) : 'todos'} onValueChange={(v) => ir({ tecnico: v === 'todos' ? null : v })}>
          <SelectTrigger className="h-10 w-full sm:w-64" aria-label="Persona"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="todos">Todas las personas</SelectItem>
            {conGrabacion.map((t) => <SelectItem key={t.id} value={String(t.id)}>{t.nombre}</SelectItem>)}
          </SelectContent>
        </Select>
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
          <p className="font-medium">Sin llamadas grabadas {desde === lunesDe(hoy) ? 'esta semana' : `del ${nombreSemana(desde, hasta)}`}</p>
          <p className="max-w-md text-sm text-muted-foreground">
            La grabación se activa por persona en <Link to="/tecnicos" className="font-medium text-primary underline-offset-4 hover:underline">Técnicos</Link> →
            Editar datos → «Grabar llamadas de trabajo». Luego la app le pide los permisos.
          </p>
        </div>
      ) : (
        <section className="rounded-xl border bg-card" aria-label="Llamadas">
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
          <ul className="divide-y">
            {r!.grabaciones.map((g) => (
              <FilaLlamada
                key={g.id}
                g={g}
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

function FilaLlamada({ g, puedeEscuchar, sonando, alSonar, alVerAccesos }: {
  g: Grabacion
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
  const Direccion = g.direccion === 'entrante' ? PhoneIncomingIcon : g.direccion === 'saliente' ? PhoneOutgoingIcon : null
  const borrada = g.estado === 'borrada'
  const duracion = g.duracion_llamada_s ?? g.duracion_s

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
      <div className="flex flex-wrap items-center gap-3">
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
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate font-medium">{g.tecnico.nombre}</span>
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', COLOR_CANAL[g.canal])}>
              <Icono className="size-3" aria-hidden /> {CANALES[g.canal]}
            </span>
            {g.estado === 'recibida' && <span className="text-xs text-muted-foreground">Ajustando volumen…</span>}
            {g.estado === 'error' && <span className="text-xs text-aviso" title="Se escucha el audio original">Volumen sin ajustar</span>}
            {borrada && <span className="text-xs text-muted-foreground">Audio borrado (retención)</span>}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground tabular-nums">
            {Direccion && <Direccion className="size-3.5" aria-label={g.direccion!} />}
            {g.numero ? formatoCelular(g.numero) : g.canal === 'telefono' ? 'Número no disponible' : 'Contacto de WhatsApp'}
            <span aria-hidden>·</span>
            <span className="first-letter:uppercase">{fechaCorta(g.inicio.slice(0, 10))}</span> {hora(g.inicio)}
            <span aria-hidden>·</span>
            {duracionAudio(duracion)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="sm" onClick={alVerAccesos} className="text-muted-foreground" title="Quién la escuchó">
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
