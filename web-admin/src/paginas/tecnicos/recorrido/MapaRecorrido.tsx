import 'leaflet/dist/leaflet.css'

import L from 'leaflet'
import { useEffect, useMemo, useRef } from 'react'
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, useMap, ZoomControl } from 'react-leaflet'

import type { Parada, PuntoRecorrido } from './datos'
import { tramos } from './linea'

const LA_PAZ: L.LatLngTuple = [-16.5, -68.15]

export type Enfoque =
  | { tipo: 'todo' }
  | { tipo: 'punto'; lat: number; lng: number }
  | { tipo: 'zona'; puntos: { lat: number; lng: number }[] }

function iconoParada(numero: number, activa: boolean) {
  const tam = activa ? 34 : 26
  return L.divIcon({
    className: '',
    html: `<div class="marcador-parada${activa ? ' marcador-activo' : ''}">${numero}</div>`,
    iconSize: [tam, tam],
    iconAnchor: [tam / 2, tam / 2],
  })
}

function iconoExtremo(texto: string, clase: string) {
  return L.divIcon({ className: '', html: `<div class="marcador-extremo ${clase}">${texto}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] })
}

const ICONO_ENTRADA = iconoExtremo('E', 'marcador-entrada')
const ICONO_SALIDA = iconoExtremo('S', 'marcador-salida')
const ICONO_POSICION = L.divIcon({ className: '', html: '<div class="marcador-posicion"></div>', iconSize: [18, 18], iconAnchor: [9, 9] })

interface Props {
  puntos: PuntoRecorrido[]
  paradas: Parada[]
  /** Parada elegida en la línea de tiempo (1..n). */
  paradaActiva: number | null
  /** Posición del reproductor. */
  posicion: { lat: number; lng: number } | null
  /** Hasta dónde ya pasó el reproductor (el recorrido hecho se resalta). */
  horaReproduccion: number | null
  enfoque: Enfoque
  /** Cambia para volver a aplicar el mismo enfoque. */
  enfoqueN: number
  terminada: boolean
  /** Tramo elegido (A → B): se resalta y el resto del día queda atenuado. */
  resaltado: { inicio: number; fin: number } | null
  alElegirParada(numero: number): void
}

const ms = (iso: string) => new Date(iso).getTime()

/** Puntos del tramo [inicio, fin], con el punto anterior y el siguiente para que la línea llegue a A y a B. */
export function puntosDelTramo(puntos: PuntoRecorrido[], inicio: number, fin: number) {
  let desde = puntos.findIndex((p) => ms(p.hora) >= inicio)
  if (desde < 0) return []
  let hasta = desde
  while (hasta + 1 < puntos.length && ms(puntos[hasta + 1].hora) <= fin) hasta++
  if (desde > 0) desde--
  if (hasta + 1 < puntos.length) hasta++
  return puntos.slice(desde, hasta + 1)
}

export function MapaRecorrido({ puntos, paradas, paradaActiva, posicion, horaReproduccion, enfoque, enfoqueN, terminada, resaltado, alElegirParada }: Props) {
  const lineas = useMemo(() => tramos(puntos).map((t) => t.map((p) => [p.lat, p.lng] as L.LatLngTuple)), [puntos])
  const hechas = useMemo(() => {
    if (horaReproduccion == null) return []
    // Con un tramo elegido, lo recorrido se cuenta desde su inicio
    const base = resaltado ? puntosDelTramo(puntos, resaltado.inicio, resaltado.fin) : puntos
    return tramos(base.filter((p) => ms(p.hora) <= horaReproduccion)).map((t) => t.map((p) => [p.lat, p.lng] as L.LatLngTuple))
  }, [puntos, horaReproduccion, resaltado])

  const lineasResaltadas = useMemo(
    () => (resaltado ? tramos(puntosDelTramo(puntos, resaltado.inicio, resaltado.fin)).map((t) => t.map((p) => [p.lat, p.lng] as L.LatLngTuple)) : []),
    [puntos, resaltado],
  )
  // Paradas en los extremos del tramo (o dentro): no se atenúan
  const enTramo = (p: Parada) =>
    !resaltado || (ms(p.fin) >= resaltado.inicio - 60_000 && ms(p.inicio) <= resaltado.fin + 60_000)

  const primero = puntos[0]
  const ultimo = puntos[puntos.length - 1]

  return (
    <MapContainer center={LA_PAZ} zoom={12} className="size-full" zoomSnap={0.5} zoomControl={false}>
      {/* Abajo a la derecha (como Google Maps): arriba quedan el tramo elegido y "Centrar" */}
      <ZoomControl position="bottomright" />
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        maxZoom={19}
      />
      {lineas.map((l, i) => (
        <Polyline
          key={`l${i}`}
          positions={l}
          pathOptions={
            resaltado
              ? { color: '#64748b', weight: 3, opacity: 0.35 }
              : { color: '#0185b6', weight: 4, opacity: horaReproduccion == null ? 0.85 : 0.35 }
          }
        />
      ))}
      {lineasResaltadas.map((l, i) => (
        <Polyline key={`r${i}-${resaltado?.inicio}`} positions={l} pathOptions={{ color: '#0185b6', weight: 6, opacity: 0.95 }} />
      ))}
      {hechas.map((l, i) => (
        <Polyline key={`h${i}`} positions={l} pathOptions={{ color: '#1c1c62', weight: 5, opacity: 0.9 }} />
      ))}
      {/* Puntos chicos: dónde se registró cada ubicación */}
      {puntos.length <= 1500 &&
        puntos.map((p, i) => (
          <CircleMarker
            key={i}
            center={[p.lat, p.lng]}
            radius={2}
            pathOptions={resaltado ? { color: '#64748b', weight: 1, opacity: 0.3, fillOpacity: 0.3 } : { color: '#0185b6', weight: 1, fillOpacity: 0.8 }}
          />
        ))}
      {primero && <Marker position={[primero.lat, primero.lng]} icon={ICONO_ENTRADA} title="Primer punto de la jornada" />}
      {ultimo && terminada && <Marker position={[ultimo.lat, ultimo.lng]} icon={ICONO_SALIDA} title="Último punto de la jornada" />}
      {paradas.map((p, i) => (
        <Marker
          key={`p${i}`}
          position={[p.lat, p.lng]}
          icon={iconoParada(i + 1, paradaActiva === i + 1)}
          zIndexOffset={paradaActiva === i + 1 ? 1000 : 500}
          opacity={enTramo(p) ? 1 : 0.35}
          title={`Parada ${i + 1} · ${p.duracion_min} min`}
          eventHandlers={{ click: () => alElegirParada(i + 1) }}
        />
      ))}
      {posicion && <Marker position={[posicion.lat, posicion.lng]} icon={ICONO_POSICION} zIndexOffset={2000} interactive={false} />}
      <Camara puntos={puntos} enfoque={enfoque} enfoqueN={enfoqueN} />
    </MapContainer>
  )
}

/**
 * Encuadre del mapa. Leaflet calcula el encuadre con el tamaño del contenedor: si el mapa se creó
 * oculto o cambió de tamaño (pestañas, celular, el resumen que aparece arriba), el recorrido quedaba
 * corrido o mostraba La Paz entera. Por eso se vuelve a medir con un ResizeObserver y, mientras la
 * persona no haya movido el mapa, se vuelve a encuadrar.
 */
function Camara({ puntos, enfoque, enfoqueN }: { puntos: PuntoRecorrido[]; enfoque: Enfoque; enfoqueN: number }) {
  const mapa = useMap()
  const movidoPorPersona = useRef(false)
  const moviendo = useRef(false)
  const aplicar = useRef<() => void>(() => {})

  // Se actualiza en cada render (antes que los otros efectos) para usar el enfoque y los puntos al día
  useEffect(() => {
    aplicar.current = () => {
      const tam = mapa.getSize()
      if (tam.x === 0 || tam.y === 0) return // oculto: se encuadra cuando tenga tamaño
      moviendo.current = true
      const encuadrar = (coords: L.LatLngTuple[]) => {
        if (coords.length === 0) return
        if (coords.length === 1) mapa.setView(coords[0], 16, { animate: false })
        else mapa.fitBounds(L.latLngBounds(coords), { padding: [48, 48], maxZoom: 17, animate: false })
      }
      if (enfoque.tipo === 'punto') mapa.setView([enfoque.lat, enfoque.lng], Math.max(mapa.getZoom(), 16), { animate: true })
      else if (enfoque.tipo === 'zona') encuadrar(enfoque.puntos.map((p) => [p.lat, p.lng]))
      else encuadrar(puntos.map((p) => [p.lat, p.lng]))
      // El "moveend" de este encuadre llega enseguida; lo que venga después lo movió la persona
      setTimeout(() => { moviendo.current = false }, 400)
    }
  })

  // Si la persona arrastra o hace zoom, no se le cambia el encuadre al redimensionar
  useEffect(() => {
    const alMover = () => { if (!moviendo.current) movidoPorPersona.current = true }
    mapa.on('dragstart zoomstart', alMover)
    return () => { mapa.off('dragstart zoomstart', alMover) }
  }, [mapa])

  // Nuevo enfoque pedido (al abrir el día, al elegir un tramo o con "Centrar")
  useEffect(() => {
    movidoPorPersona.current = false
    mapa.invalidateSize({ pan: false })
    aplicar.current()
    // Solo cuando se pide un enfoque nuevo (no en cada actualización de datos)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapa, enfoqueN])

  useEffect(() => {
    const contenedor = mapa.getContainer()
    let antes = { x: contenedor.clientWidth, y: contenedor.clientHeight }
    const observador = new ResizeObserver(() => {
      const ahora = { x: contenedor.clientWidth, y: contenedor.clientHeight }
      if (ahora.x === antes.x && ahora.y === antes.y) return
      antes = ahora
      mapa.invalidateSize({ pan: false })
      if (!movidoPorPersona.current) aplicar.current()
    })
    observador.observe(contenedor)
    return () => observador.disconnect()
  }, [mapa])
  return null
}
