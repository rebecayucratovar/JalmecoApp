/** Línea de tiempo y reproducción del recorrido (lógica pura, sin interfaz). */
import type { Parada, PuntoRecorrido, Recorrido } from './datos'

/** Igual que el backend: un hueco más largo corta el trayecto (no se dibuja una recta a través). */
export const MAX_HUECO_MS = 20 * 60_000
const MIN_TRAMO_MS = 60_000

/** Un hueco entre dos jornadas es "salida al almuerzo" si cae en la franja con este margen. */
const MARGEN_ALMUERZO_MS = 30 * 60_000

/**
 * Almuerzo "según las marcaciones de Odoo" (sin franja fija): el primer hueco entre dos jornadas que
 * empieza entre las 10:30 y las 16:30 y dura de 15 min a 3 h (cubre el almuerzo corrido, p. ej. 14–15).
 */
const ALMUERZO_DESDE_MIN = 10 * 60 + 30
const ALMUERZO_HASTA_MIN = 16 * 60 + 30
const ALMUERZO_MIN_MS = 15 * 60_000
const ALMUERZO_MAX_MS = 3 * 60 * 60_000

const formatoHora = new Intl.DateTimeFormat('en-US', { timeZone: 'America/La_Paz', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })

/** Minutos desde la medianoche, en hora de La Paz. */
function minutoDelDia(t: number) {
  const partes = formatoHora.formatToParts(new Date(t))
  const valor = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value ?? 0)
  return valor('hour') * 60 + valor('minute')
}

export type Evento =
  | { tipo: 'entrada'; hora: number; regreso?: boolean }
  | { tipo: 'salida'; hora: number; automatica?: boolean; almuerzo?: boolean }
  | { tipo: 'en_curso'; hora: number }
  | { tipo: 'parada'; inicio: number; fin: number; numero: number; parada: Parada }
  | { tipo: 'trayecto'; inicio: number; fin: number; metros: number }
  | { tipo: 'sin_datos'; inicio: number; fin: number }
  /** `marcada`: marcó salida y regreso del almuerzo en Odoo (hueco entre dos jornadas). */
  | { tipo: 'pausa'; inicio: number; fin: number; nombre: string; marcada?: boolean }

const ms = (iso: string) => new Date(iso).getTime()

export function distanciaM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = 6_371_000
  const rad = Math.PI / 180
  const df = (b.lat - a.lat) * rad
  const dl = (b.lng - a.lng) * rad
  const h = Math.sin(df / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dl / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(h))
}

/** Tramos continuos para dibujar (se corta en los huecos largos). */
export function tramos(puntos: PuntoRecorrido[]): PuntoRecorrido[][] {
  const salida: PuntoRecorrido[][] = []
  let actual: PuntoRecorrido[] = []
  for (const p of puntos) {
    if (actual.length && ms(p.hora) - ms(actual[actual.length - 1].hora) > MAX_HUECO_MS) {
      salida.push(actual)
      actual = []
    }
    actual.push(p)
  }
  if (actual.length) salida.push(actual)
  return salida
}

/** Metros recorridos entre dos horas (sin cruzar huecos largos). */
export function metrosEntre(puntos: PuntoRecorrido[], desde: number, hasta: number) {
  let total = 0
  for (let i = 1; i < puntos.length; i++) {
    const a = ms(puntos[i - 1].hora)
    const b = ms(puntos[i].hora)
    if (a >= desde && b <= hasta && b - a <= MAX_HUECO_MS) total += distanciaM(puntos[i - 1], puntos[i])
  }
  return total
}

/**
 * Arma la línea de tiempo: entrada → trayecto → parada → … → almuerzo → … → salida (o "en curso").
 * `ahora` se usa para la jornada que sigue abierta.
 */
export function construirLinea(r: Recorrido, ahora: number = Date.now()): Evento[] {
  const eventos: Evento[] = []
  let numero = 0
  const ultimoPunto = r.puntos.length ? ms(r.puntos[r.puntos.length - 1].hora) : 0

  // Almuerzo marcado en Odoo: salió (fin de una jornada) y volvió (inicio de la siguiente) cerca de la
  // franja. Se muestra UN almuerzo entre las dos, no un pedacito al final de una y otro al inicio de la otra.
  let yaHuboAlmuerzo = false
  const almuerzoTras = r.jornadas.map((j, k) => {
    const siguiente = r.jornadas[k + 1]
    if (!j.fin || !siguiente) return null
    const desde = ms(j.fin)
    const hasta = ms(siguiente.inicio)
    const p = r.pausas.find((x) => desde < ms(x.fin) && hasta > ms(x.inicio)
      && desde >= ms(x.inicio) - MARGEN_ALMUERZO_MS && hasta <= ms(x.fin) + MARGEN_ALMUERZO_MS)
    if (p) return { pausa: p, desde, hasta }
    // Sin franja fija (almuerzo según marcaciones): el primer hueco "de almuerzo" del día
    if (!r.pausas.length && !yaHuboAlmuerzo) {
      const empieza = minutoDelDia(desde)
      const largo = hasta - desde
      if (empieza >= ALMUERZO_DESDE_MIN && empieza <= ALMUERZO_HASTA_MIN && largo >= ALMUERZO_MIN_MS && largo <= ALMUERZO_MAX_MS) {
        yaHuboAlmuerzo = true
        return { pausa: { nombre: 'Almuerzo', inicio: j.fin, fin: siguiente.inicio }, desde, hasta }
      }
    }
    return null
  })

  r.jornadas.forEach((j, k) => {
    const inicio = ms(j.inicio)
    const fin = j.fin ? ms(j.fin) : Math.max(Math.min(ahora, Date.now()), ultimoPunto)
    const alSalir = almuerzoTras[k]
    const alVolver = k > 0 ? almuerzoTras[k - 1] : null
    eventos.push({ tipo: 'entrada', hora: inicio, ...(alVolver && { regreso: true }) })

    // Pedazos de la franja dentro de la jornada. Los que tocan la salida/regreso del almuerzo marcado
    // no se muestran aparte: solo recortan el tramo útil (en la franja no hay puntos, por privacidad).
    let inicioUtil = inicio
    let finUtil = fin
    const pausas = r.pausas
      .map((p) => ({ tipo: 'pausa' as const, inicio: Math.max(ms(p.inicio), inicio), fin: Math.min(ms(p.fin), fin), nombre: p.nombre, p }))
      .filter((x) => x.fin > x.inicio)
      .filter((x) => {
        if (alSalir && x.p === alSalir.pausa && x.fin === fin) { finUtil = x.inicio; return false }
        if (alVolver && x.p === alVolver.pausa && x.inicio === inicio) { inicioUtil = x.fin; return false }
        return true
      })
      .map(({ p: _p, ...x }) => x)

    // Paradas y pausas de esta jornada, en orden
    const dentro: Evento[] = [
      ...r.paradas
        .filter((p) => ms(p.inicio) >= inicio && ms(p.inicio) <= fin)
        .map((p) => ({ tipo: 'parada' as const, inicio: ms(p.inicio), fin: ms(p.fin), numero: 0, parada: p })),
      ...pausas,
    ].sort((a, b) => (a as { inicio: number }).inicio - (b as { inicio: number }).inicio)

    let cursor = inicioUtil
    // Entre dos eventos: trayectos, cortados por "sin datos" donde no hubo puntos por más de 20 min
    const hueco = (desde: number, hasta: number) => {
      if (hasta - desde < MIN_TRAMO_MS) return
      const marcas = [desde, ...r.puntos.map((p) => ms(p.hora)).filter((x) => x > desde && x < hasta), hasta]
      let inicioTramo = desde
      const trayecto = (a: number, b: number) => {
        if (b - a >= MIN_TRAMO_MS) eventos.push({ tipo: 'trayecto', inicio: a, fin: b, metros: metrosEntre(r.puntos, a, b) })
      }
      for (let k = 1; k < marcas.length; k++) {
        if (marcas[k] - marcas[k - 1] > MAX_HUECO_MS) {
          trayecto(inicioTramo, marcas[k - 1])
          eventos.push({ tipo: 'sin_datos', inicio: marcas[k - 1], fin: marcas[k] })
          inicioTramo = marcas[k]
        }
      }
      trayecto(inicioTramo, hasta)
    }
    for (const e of dentro) {
      const ev = e as Extract<Evento, { inicio: number }>
      hueco(cursor, ev.inicio)
      if (ev.tipo === 'parada') eventos.push({ ...ev, numero: ++numero })
      else eventos.push(ev)
      cursor = Math.max(cursor, ev.fin)
    }
    hueco(cursor, finUtil)
    eventos.push(j.fin
      ? { tipo: 'salida', hora: fin, automatica: j.cierre_automatico, ...(alSalir && { almuerzo: true }) }
      : { tipo: 'en_curso', hora: fin })
    if (alSalir) {
      eventos.push({ tipo: 'pausa', inicio: alSalir.desde, fin: alSalir.hasta, nombre: alSalir.pausa.nombre, marcada: true })
    }
  })
  return eventos
}

/**
 * Un "paso" del día, como en la Cronología de Google: una parada, o el tramo entre dos (A → B).
 * Los trayectos seguidos (cortados por "sin datos") forman un solo tramo.
 */
export interface Paso {
  tipo: 'parada' | 'tramo'
  /** Índices de los eventos de la línea de tiempo que lo forman. */
  eventos: number[]
  inicio: number
  fin: number
  desde: string
  hasta: string
  metros: number
  /** El tramo tiene huecos sin datos del GPS. */
  conHuecos: boolean
  /** Número de la parada (solo `parada`). */
  numero?: number
}

function nombreDe(e: Evento | undefined, comoOrigen: boolean): string {
  if (!e) return comoOrigen ? 'Inicio' : 'Fin'
  switch (e.tipo) {
    case 'parada': return `Parada ${e.numero}`
    case 'entrada': return e.regreso ? 'Regreso del almuerzo' : 'Entrada'
    case 'salida': return e.almuerzo ? 'Salida al almuerzo' : 'Salida'
    case 'en_curso': return 'Ahora'
    default: return comoOrigen ? 'Inicio' : 'Fin'
  }
}

export function construirPasos(eventos: Evento[]): Paso[] {
  const pasos: Paso[] = []
  let tramo: Paso | null = null
  const cerrar = (destino: Evento | undefined) => {
    if (!tramo) return
    tramo.hasta = nombreDe(destino, false)
    pasos.push(tramo)
    tramo = null
  }
  eventos.forEach((e, i) => {
    if (e.tipo === 'trayecto' || e.tipo === 'sin_datos') {
      if (!tramo) {
        // Origen: el último evento "con lugar" antes del tramo
        let k = i - 1
        while (k >= 0 && (eventos[k].tipo === 'trayecto' || eventos[k].tipo === 'sin_datos')) k--
        tramo = { tipo: 'tramo', eventos: [], inicio: e.inicio, fin: e.fin, desde: nombreDe(eventos[k], true), hasta: '', metros: 0, conHuecos: false }
      }
      tramo.eventos.push(i)
      tramo.fin = e.fin
      if (e.tipo === 'trayecto') tramo.metros += e.metros
      else tramo.conHuecos = true
      return
    }
    cerrar(e)
    if (e.tipo === 'parada') {
      const nombre = `Parada ${e.numero}`
      pasos.push({ tipo: 'parada', eventos: [i], inicio: e.inicio, fin: e.fin, desde: nombre, hasta: nombre, metros: 0, conHuecos: false, numero: e.numero })
    }
  })
  cerrar(undefined)
  return pasos
}

/** Dónde estaba a la hora `t` (interpolando entre puntos). null si está en un hueco sin datos. */
export function posicionEn(puntos: PuntoRecorrido[], t: number): { lat: number; lng: number } | null {
  if (!puntos.length) return null
  let bajo = 0
  let alto = puntos.length - 1
  if (t <= ms(puntos[0].hora)) return puntos[0]
  if (t >= ms(puntos[alto].hora)) return puntos[alto]
  while (alto - bajo > 1) {
    const medio = (bajo + alto) >> 1
    if (ms(puntos[medio].hora) <= t) bajo = medio
    else alto = medio
  }
  const a = puntos[bajo]
  const b = puntos[alto]
  const ta = ms(a.hora)
  const tb = ms(b.hora)
  if (tb - ta > MAX_HUECO_MS) return null
  const f = tb === ta ? 0 : (t - ta) / (tb - ta)
  return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }
}

/** "14 min", "2 h 08". */
export function duracion(minutos: number): string {
  const m = Math.max(0, Math.round(minutos))
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

/** "350 m", "14,8 km". */
export function distanciaTexto(metros: number): string {
  if (metros < 1000) return `${Math.round(metros)} m`
  return `${(metros / 1000).toLocaleString('es-BO', { maximumFractionDigits: 1 })} km`
}
