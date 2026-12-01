import { describe, expect, it } from 'vitest'

import { hoyLaPaz, sumarDias, type PuntoRecorrido, type Recorrido } from './datos'
import { grillaDelMes, sumarMeses } from './Calendario'
import { construirLinea, construirPasos, distanciaTexto, duracion, posicionEn, tramos } from './linea'
import { puntosDelTramo } from './MapaRecorrido'

// Horas de La Paz (UTC−4) del 10/11/2026
const lp = (h: number, m = 0) => `2026-11-10T${String(h + 4).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`
const t = (h: number, m = 0) => new Date(lp(h, m)).getTime()
const pt = (h: number, m: number, lat: number): PuntoRecorrido => ({ lat, lng: -68.1, hora: lp(h, m), velocidad: null, bateria: null })

function recorrido(extra: Partial<Recorrido> = {}): Recorrido {
  return {
    fecha: '2026-11-10',
    jornadas: [{ id: 1, inicio: lp(8), fin: lp(17), estado: 'cerrada' }],
    resumen: { en_jornada_min: 480, en_paradas_min: 0, paradas: 1, distancia_km: 1, puntos: 0 },
    puntos: [pt(8, 0, -16.5), pt(8, 10, -16.51), pt(8, 20, -16.52), pt(9, 0, -16.52), pt(11, 50, -16.52),
      pt(13, 0, -16.52), pt(13, 10, -16.53), pt(16, 50, -16.53)],
    paradas: [{ lat: -16.52, lng: -68.1, inicio: lp(8, 20), fin: lp(9, 0), duracion_min: 40 }],
    pausas: [{ nombre: 'Almuerzo', inicio: lp(12), fin: lp(13) }],
    ...extra,
  }
}

describe('línea de tiempo', () => {
  it('entrada → trayecto → parada → … → almuerzo → … → salida', () => {
    const eventos = construirLinea(recorrido())
    expect(eventos.map((e) => e.tipo)).toEqual([
      'entrada', 'trayecto', 'parada',
      'sin_datos', 'trayecto', // 9:00–11:50 sin puntos; 11:50–12:00
      'pausa',
      'trayecto', 'sin_datos', 'trayecto', // 13:00–13:10; 13:10–16:50 sin puntos; 16:50–17:00
      'salida',
    ])
    const parada = eventos[2]
    expect(parada.tipo === 'parada' && parada.numero).toBe(1)
    const primerTrayecto = eventos[1]
    expect(primerTrayecto.tipo === 'trayecto' && Math.round(primerTrayecto.metros / 100)).toBe(22) // ~2,2 km
  })

  it('almuerzo marcado en Odoo: un solo almuerzo entre la salida y el regreso', () => {
    const eventos = construirLinea(recorrido({
      jornadas: [
        { id: 1, inicio: lp(8), fin: lp(12, 2), estado: 'cerrada' },
        { id: 2, inicio: lp(12, 58), fin: lp(17), estado: 'cerrada' },
      ],
    }))
    const almuerzos = eventos.filter((e) => e.tipo === 'pausa')
    expect(almuerzos).toEqual([{ tipo: 'pausa', inicio: t(12, 2), fin: t(12, 58), nombre: 'Almuerzo', marcada: true }])
    const i = eventos.findIndex((e) => e.tipo === 'pausa')
    expect(eventos[i - 1]).toMatchObject({ tipo: 'salida', hora: t(12, 2), almuerzo: true })
    expect(eventos[i + 1]).toMatchObject({ tipo: 'entrada', hora: t(12, 58), regreso: true })
    // Sin tramos "fantasma" de 12:00–12:02 ni 12:58–13:00 (en la franja no hay puntos)
    expect(eventos.some((e) => 'inicio' in e && e.tipo === 'trayecto' && e.inicio >= t(12) && e.inicio < t(13))).toBe(false)
  })

  it('una salida lejos del almuerzo no se toma como almuerzo', () => {
    const eventos = construirLinea(recorrido({
      jornadas: [
        { id: 1, inicio: lp(8), fin: lp(10), estado: 'cerrada' },
        { id: 2, inicio: lp(15), fin: lp(17), estado: 'cerrada' },
      ],
    }))
    expect(eventos.some((e) => e.tipo === 'pausa')).toBe(false)
    expect(eventos.some((e) => e.tipo === 'salida' && e.almuerzo)).toBe(false)
  })

  it('jornada abierta termina en "en curso"', () => {
    const eventos = construirLinea(recorrido({ jornadas: [{ id: 1, inicio: lp(8), fin: null, estado: 'activa' }], pausas: [] }), t(10))
    expect(eventos[eventos.length - 1].tipo).toBe('en_curso')
  })

  it('almuerzo según marcaciones: el almuerzo corrido (14–15) se reconoce sin franja fija', () => {
    const eventos = construirLinea(recorrido({
      pausas: [],
      jornadas: [
        { id: 1, inicio: lp(8), fin: lp(14), estado: 'cerrada' },
        { id: 2, inicio: lp(15), fin: lp(18), estado: 'cerrada' },
      ],
    }))
    const almuerzo = eventos.filter((e) => e.tipo === 'pausa')
    expect(almuerzo).toHaveLength(1)
    expect(almuerzo[0]).toMatchObject({ nombre: 'Almuerzo', marcada: true, inicio: t(14), fin: t(15) })
    expect(eventos.some((e) => e.tipo === 'salida' && e.almuerzo)).toBe(true)
  })

  it('horario continuo (sin marcar almuerzo): no aparece ningún almuerzo', () => {
    const eventos = construirLinea(recorrido({ pausas: [], jornadas: [{ id: 1, inicio: lp(8), fin: lp(17), estado: 'cerrada' }] }))
    expect(eventos.some((e) => e.tipo === 'pausa')).toBe(false)
  })

  it('tramos se cortan en huecos de más de 20 min (no se dibuja a través del almuerzo)', () => {
    expect(tramos(recorrido().puntos).map((x) => x.length)).toEqual([3, 1, 1, 2, 1])
  })
})

describe('reproducción', () => {
  it('interpola entre puntos y no inventa posición en un hueco', () => {
    const puntos = [pt(8, 0, -16.5), pt(8, 10, -16.51), pt(9, 0, -16.6)]
    expect(posicionEn(puntos, t(8, 5))?.lat).toBeCloseTo(-16.505, 5)
    expect(posicionEn(puntos, t(7))?.lat).toBe(-16.5)
    expect(posicionEn(puntos, t(8, 30))).toBeNull()
  })
})

describe('formatos y fechas', () => {
  it('duración y distancia', () => {
    expect(duracion(14)).toBe('14 min')
    expect(duracion(128)).toBe('2 h 08')
    expect(distanciaTexto(350)).toBe('350 m')
    expect(distanciaTexto(14_800)).toBe('14,8 km')
  })

  it('fechas en La Paz', () => {
    expect(hoyLaPaz(new Date('2026-11-12T02:30:00Z'))).toBe('2026-11-11') // 22:30 del 11 en La Paz
    expect(sumarDias('2026-11-30', 1)).toBe('2026-12-01')
    expect(sumarDias('2026-01-01', -1)).toBe('2025-12-31')
  })
})

describe('pasos (parada / tramo A → B)', () => {
  it('une los trayectos seguidos en un tramo con su origen y destino', () => {
    const r = recorrido({ pausas: [] })
    const eventos = construirLinea(r)
    const pasos = construirPasos(eventos)
    expect(pasos.map((p) => `${p.tipo}:${p.desde}→${p.hasta}`)).toEqual([
      'tramo:Entrada→Parada 1',
      'parada:Parada 1→Parada 1',
      'tramo:Parada 1→Salida', // 9:00–17:00, con huecos sin GPS
    ])
    const ultimo = pasos[2]
    expect(ultimo.conHuecos).toBe(true)
    expect(ultimo.eventos.every((i) => ['trayecto', 'sin_datos'].includes(eventos[i].tipo))).toBe(true)
    expect(pasos[0].metros).toBeGreaterThan(2000)
  })

  it('puntos del tramo: incluye el punto anterior y el siguiente', () => {
    const r = recorrido()
    expect(puntosDelTramo(r.puntos, t(8, 5), t(8, 15)).map((p) => p.hora)).toEqual([lp(8, 0), lp(8, 10), lp(8, 20)])
    expect(puntosDelTramo(r.puntos, t(18), t(19))).toEqual([])
  })
})

describe('calendario', () => {
  it('grilla de lunes a domingo', () => {
    const g = grillaDelMes('2026-11') // 1/11/2026 es domingo
    expect(g.slice(0, 7)).toEqual([null, null, null, null, null, null, '2026-11-01'])
    expect(g[g.length - 1]).toBe('2026-11-30')
    expect(grillaDelMes('2026-02').filter(Boolean)).toHaveLength(28)
  })
  it('suma meses cruzando el año', () => {
    expect(sumarMeses('2026-12', 1)).toBe('2027-01')
    expect(sumarMeses('2026-01', -1)).toBe('2025-12')
  })
})
