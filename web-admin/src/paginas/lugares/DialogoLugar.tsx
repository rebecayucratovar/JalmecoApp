import { Loader2Icon, Trash2Icon } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { erroresPorCampo } from '@/lib/api'
import { cn } from '@/lib/utils'

import { coordenadasDeTexto, ORDEN_TIPOS, TIPOS_LUGAR, useBorrarLugar, useGuardarLugar, type DatosLugar, type Lugar, type TipoLugar } from './datos'
import { ElegirPunto } from './MapaLugares'

const CIUDADES = ['La Paz', 'Cochabamba', 'Santa Cruz', 'Oruro', 'Sucre', 'Potosí', 'Tarija', 'Trinidad', 'Cobija']
const RADIOS = [100, 150, 300, 500]

interface Props {
  abierto: boolean
  alCambiar(abierto: boolean): void
  /** Editar uno existente; sin él, se crea uno nuevo. */
  lugar?: Lugar | null
  /** Para "Agregar lugar" desde una parada: el punto y una referencia en el mapa. */
  semilla?: { lat: number; lng: number; etiqueta: string; ciudad?: string }
  alGuardar?(l: Lugar): void
}

export function DialogoLugar({ abierto, alCambiar, lugar, semilla, alGuardar }: Props) {
  return (
    <Dialog open={abierto} onOpenChange={alCambiar}>
      <DialogContent className="sm:max-w-2xl">
        {abierto && <Contenido lugar={lugar ?? null} semilla={semilla} alCerrar={() => alCambiar(false)} alGuardar={alGuardar} />}
      </DialogContent>
    </Dialog>
  )
}

interface Campos {
  nombre: string
  tipo: TipoLugar
  ciudad: string
  direccion: string
  radio_m: number
  activo: boolean
  punto: { lat: number; lng: number } | null
}

function Contenido({ lugar, semilla, alCerrar, alGuardar }: { lugar: Lugar | null; semilla?: Props['semilla']; alCerrar(): void; alGuardar?(l: Lugar): void }) {
  const guardar = useGuardarLugar(lugar?.id ?? null)
  const borrar = useBorrarLugar()
  const original: Campos = {
    nombre: lugar?.nombre ?? '',
    tipo: lugar?.tipo ?? 'cliente_mantenimiento',
    ciudad: lugar?.ciudad ?? semilla?.ciudad ?? '',
    direccion: lugar?.direccion ?? '',
    radio_m: lugar?.radio_m ?? 150,
    activo: lugar?.activo ?? true,
    punto: lugar?.lat != null && lugar.lng != null ? { lat: lugar.lat, lng: lugar.lng } : semilla ? { lat: semilla.lat, lng: semilla.lng } : null,
  }
  const [c, setC] = useState<Campos>(original)
  const [texto, setTexto] = useState('')
  const deOdoo = lugar?.origen === 'odoo'
  const errores = erroresPorCampo(guardar.error)
  const errorGeneral = guardar.isError && Object.keys(errores).length === 0 ? guardar.error.message : null
  const cambiar = <K extends keyof Campos>(k: K, v: Campos[K]) => setC((x) => ({ ...x, [k]: v }))

  // Pegaron coordenadas o un enlace largo: se ubica al instante. Los enlaces cortos los abre el servidor al guardar.
  function alPegar(valor: string) {
    setTexto(valor)
    const p = coordenadasDeTexto(valor)
    if (p) cambiar('punto', p)
  }
  const enlacePendiente = texto.trim() !== '' && !coordenadasDeTexto(texto)

  function enviar(e: FormEvent) {
    e.preventDefault()
    const datos: Partial<DatosLugar> = {}
    for (const k of ['nombre', 'tipo', 'ciudad', 'direccion', 'radio_m', 'activo'] as const) {
      if (!lugar || c[k] !== original[k]) (datos as Record<string, unknown>)[k] = c[k]
    }
    if (enlacePendiente) datos.enlace = texto.trim()
    else if (!lugar || c.punto?.lat !== original.punto?.lat || c.punto?.lng !== original.punto?.lng) {
      datos.lat = c.punto?.lat ?? null
      datos.lng = c.punto?.lng ?? null
    }
    if (lugar && Object.keys(datos).length === 0) return alCerrar()
    guardar.mutate(datos, {
      onSuccess: (l) => {
        toast.success(lugar ? 'Lugar guardado' : `“${l.nombre}” agregado a los lugares autorizados`)
        alCerrar()
        alGuardar?.(l)
      },
    })
  }

  return (
    <form onSubmit={enviar} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{lugar ? 'Editar lugar' : 'Nuevo lugar autorizado'}</DialogTitle>
        <DialogDescription>
          Las paradas dentro del radio cuentan como autorizadas. Toca el mapa o arrastra el punto para ubicarlo.
        </DialogDescription>
      </DialogHeader>

      {deOdoo && (
        <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
          Cliente de Odoo: el nombre y la dirección se actualizan desde Odoo. Aquí se ajustan la ubicación, el radio y si está activo.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-[1fr_1.1fr]">
        <div className="grid content-start gap-4">
          <Campo id="nombre" etiqueta="Nombre" error={errores.nombre}>
            <Input id="nombre" value={c.nombre} onChange={(e) => cambiar('nombre', e.target.value)} disabled={deOdoo} placeholder="Ferretería El Tornillo" required />
          </Campo>
          <div className="grid gap-4">
            <Campo id="tipo" etiqueta="Tipo" error={errores.tipo}>
              <Select value={c.tipo} onValueChange={(v) => cambiar('tipo', v as TipoLugar)}>
                <SelectTrigger id="tipo" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ORDEN_TIPOS.map((t) => <SelectItem key={t} value={t}>{TIPOS_LUGAR[t].etiqueta}</SelectItem>)}
                </SelectContent>
              </Select>
            </Campo>
            <Campo id="ciudad" etiqueta="Ciudad" error={errores.ciudad}>
              <Input id="ciudad" list="ciudades-bo" value={c.ciudad} onChange={(e) => cambiar('ciudad', e.target.value)} placeholder="La Paz" />
              <datalist id="ciudades-bo">{CIUDADES.map((x) => <option key={x} value={x} />)}</datalist>
            </Campo>
          </div>
          <Campo id="direccion" etiqueta="Dirección" error={errores.direccion}>
            <Input id="direccion" value={c.direccion} onChange={(e) => cambiar('direccion', e.target.value)} disabled={deOdoo} placeholder="Av. Arce 2020" />
          </Campo>
          <Campo id="enlace" etiqueta="Ubicación" error={errores.enlace ?? errores.lat}
            ayuda={enlacePendiente ? 'Se buscará la ubicación del enlace al guardar.' : 'Pega coordenadas (-16.51, -68.12) o un enlace de Google Maps, o toca el mapa.'}>
            <Input id="enlace" value={texto} onChange={(e) => alPegar(e.target.value)} placeholder="Coordenadas o enlace de Google Maps" spellCheck={false} />
          </Campo>
          <Campo id="radio_m" etiqueta="Radio" error={errores.radio_m} ayuda="Un edificio: 100–150 m. Una obra grande o un predio: 300 m o más.">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Radio">
              {RADIOS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={c.radio_m === r}
                  onClick={() => cambiar('radio_m', r)}
                  className={cn(
                    'h-9 rounded-lg border px-3 text-sm font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    c.radio_m === r ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                  )}
                >
                  {r} m
                </button>
              ))}
              <Input
                id="radio_m"
                type="number"
                min={30}
                max={2000}
                value={c.radio_m}
                onChange={(e) => cambiar('radio_m', Number(e.target.value))}
                className="h-9 w-24"
                aria-label="Radio en metros"
              />
            </div>
          </Campo>
        </div>

        <div className="grid content-start gap-2">
          <div className="relative isolate h-64 overflow-hidden rounded-lg border md:h-full md:min-h-80">
            <ElegirPunto
              punto={c.punto}
              radio={c.radio_m || 150}
              color={TIPOS_LUGAR[c.tipo].color}
              alCambiar={(p) => { cambiar('punto', p); setTexto('') }}
              otros={semilla ? [{ lat: semilla.lat, lng: semilla.lng, etiqueta: semilla.etiqueta }] : []}
            />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {c.punto ? `${c.punto.lat.toFixed(5)}, ${c.punto.lng.toFixed(5)}` : 'Sin ubicación: no se usa para revisar paradas.'}
          </p>
        </div>
      </div>

      {lugar && (
        <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <div>
            <Label htmlFor="activo" className="text-sm font-medium text-foreground">Activo</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">Desactivado, ya no cuenta como lugar autorizado.</p>
          </div>
          <Switch id="activo" checked={c.activo} onCheckedChange={(v) => cambiar('activo', v)} />
        </div>
      )}

      {errorGeneral && <p className="text-sm text-destructive" role="alert">{errorGeneral}</p>}

      <DialogFooter className="sm:justify-between">
        {lugar && !deOdoo ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={borrar.isPending}
            onClick={() => {
              if (!window.confirm(`¿Borrar “${lugar.nombre}”? Sus paradas volverán a salir en Revisión.`)) return
              borrar.mutate(lugar.id, { onSuccess: () => { toast.success('Lugar borrado'); alCerrar() } })
            }}
          >
            <Trash2Icon /> Borrar
          </Button>
        ) : <span className="hidden sm:block" />}
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={alCerrar}>Cancelar</Button>
          <Button type="submit" disabled={guardar.isPending || !c.nombre.trim()}>
            {guardar.isPending && <Loader2Icon className="animate-spin" />}
            {lugar ? 'Guardar cambios' : 'Agregar lugar'}
          </Button>
        </div>
      </DialogFooter>
    </form>
  )
}

function Campo({ id, etiqueta, ayuda, error, children }: { id: string; etiqueta: string; ayuda?: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{etiqueta}</Label>
      <div className={cn(error && '[&_input]:border-destructive [&_input]:ring-destructive/20')} aria-invalid={!!error}>
        {children}
      </div>
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  )
}
