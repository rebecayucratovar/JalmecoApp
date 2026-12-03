import { describe, expect, it } from 'vitest'

import { lunesDe, nombreSemana } from '@/paginas/revision/datos'

import { ciudades, coordenadasDeTexto, filtrarLugares, type Lugar } from './datos'

const lugar = (extra: Partial<Lugar>): Lugar => ({
  id: 1, nombre: 'Torre Girasoles', tipo: 'cliente_mantenimiento', ciudad: 'La Paz', direccion: 'Av. Arce', lat: -16.5, lng: -68.1,
  radio_m: 150, activo: true, ubicacion: 'ok', enlace_mapa: '', origen: 'odoo', odoo_partner_id: 9, actualizado_en: '', ...extra,
})

describe('lugares', () => {
  it('coordenadas pegadas o en un enlace largo (solo de Bolivia)', () => {
    expect(coordenadasDeTexto('-16.5105, -68.1255')).toEqual({ lat: -16.5105, lng: -68.1255 })
    expect(coordenadasDeTexto('https://www.google.com/maps/place/X/@-16.5,-68.1,17z/data=!3d-16.5011!4d-68.1222')).toEqual({ lat: -16.5011, lng: -68.1222 })
    expect(coordenadasDeTexto('https://maps.app.goo.gl/abc')).toBeNull() // lo resuelve el servidor
    expect(coordenadasDeTexto('40.41, -3.70')).toBeNull()
  })

  it('filtra por estado, tipo, ciudad y texto (sin tildes)', () => {
    const ls = [
      lugar({ id: 1 }),
      lugar({ id: 2, nombre: 'Almacén El Alto', tipo: 'almacen', origen: 'manual' }),
      lugar({ id: 3, nombre: 'Hotel Cochabamba', ciudad: 'Cochabamba', ubicacion: 'sin_datos', lat: null, lng: null }),
      lugar({ id: 4, nombre: 'Viejo', activo: false }),
    ]
    const base = { busqueda: '', tipo: 'todos', ciudad: 'todas', ubicacion: 'todos' } as const
    expect(filtrarLugares(ls, base).map((l) => l.id)).toEqual([1, 2, 3])
    expect(filtrarLugares(ls, { ...base, ubicacion: 'inactivos' }).map((l) => l.id)).toEqual([4])
    expect(filtrarLugares(ls, { ...base, ubicacion: 'sin_datos' }).map((l) => l.id)).toEqual([3])
    expect(filtrarLugares(ls, { ...base, busqueda: 'almacen' }).map((l) => l.id)).toEqual([2])
    expect(filtrarLugares(ls, { ...base, ciudad: 'Cochabamba' }).map((l) => l.id)).toEqual([3])
    expect(ciudades(ls)[0]).toEqual({ ciudad: 'La Paz', cuantos: 3 })
  })
})

describe('semana de la revisión', () => {
  it('lunes de la semana y nombre corto', () => {
    expect(lunesDe('2026-11-29')).toBe('2026-11-23') // domingo
    expect(lunesDe('2026-11-23')).toBe('2026-11-23')
    expect(nombreSemana('2026-11-23', '2026-11-29')).toBe('23 – 29 nov')
    expect(nombreSemana('2026-12-28', '2027-01-03')).toBe('28 dic – 3 ene')
  })
})
