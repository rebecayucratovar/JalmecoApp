import 'leaflet/dist/leaflet.css'

import L from 'leaflet'
import { useEffect, useMemo, useRef } from 'react'
import { Circle, CircleMarker, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents, ZoomControl } from 'react-leaflet'

import { TIPOS_LUGAR, type Lugar } from './datos'

const BOLIVIA: L.LatLngBoundsExpression = [[-22.9, -69.6], [-9.7, -57.5]]
const TEJAS = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATRIBUCION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

interface Props {
  lugares: Lugar[]
  elegido: number | null
  /** Cambia para volver a encuadrar todos los lugares visibles. */
  encuadreN: number
  alElegir(id: number): void
}

/** Todos los lugares ubicados, con su radio. Canvas: cientos de círculos sin trabar el navegador. */
export function MapaLugares({ lugares, elegido, encuadreN, alElegir }: Props) {
  const ubicados = useMemo(() => lugares.filter((l) => l.lat != null && l.lng != null), [lugares])
  return (
    <MapContainer bounds={BOLIVIA} className="size-full" preferCanvas zoomControl={false} zoomSnap={0.5}>
      <TileLayer url={TEJAS} attribution={ATRIBUCION} maxZoom={19} />
      <ZoomControl position="bottomright" />
      {ubicados.map((l) => {
        const color = TIPOS_LUGAR[l.tipo].color
        const activo = l.id === elegido
        return (
          <Circle
            key={`r${l.id}`}
            center={[l.lat!, l.lng!]}
            radius={l.radio_m}
            pathOptions={{ color, weight: activo ? 3 : 1, fillOpacity: activo ? 0.25 : 0.12, opacity: l.activo ? 0.9 : 0.4, dashArray: l.activo ? undefined : '4 4' }}
            eventHandlers={{ click: () => alElegir(l.id) }}
          />
        )
      })}
      {ubicados.map((l) => (
        <CircleMarker
          key={`c${l.id}`}
          center={[l.lat!, l.lng!]}
          radius={l.id === elegido ? 8 : 5}
          pathOptions={{ color: '#fff', weight: 2, fillColor: TIPOS_LUGAR[l.tipo].color, fillOpacity: l.activo ? 1 : 0.4 }}
          eventHandlers={{ click: () => alElegir(l.id) }}
        >
          <Tooltip direction="top" offset={[0, -6]}>{l.nombre}</Tooltip>
        </CircleMarker>
      ))}
      <Encuadre lugares={ubicados} elegido={elegido} encuadreN={encuadreN} />
    </MapContainer>
  )
}

function Encuadre({ lugares, elegido, encuadreN }: { lugares: Lugar[]; elegido: number | null; encuadreN: number }) {
  const mapa = useMap()
  const lugaresRef = useRef(lugares)
  useEffect(() => {
    lugaresRef.current = lugares
  })
  // Todos los visibles (al cargar, al filtrar o con "Centrar")
  useEffect(() => {
    const ls = lugaresRef.current
    mapa.invalidateSize({ pan: false })
    if (ls.length === 0) return
    if (ls.length === 1) mapa.setView([ls[0].lat!, ls[0].lng!], 16)
    else mapa.fitBounds(L.latLngBounds(ls.map((l) => [l.lat!, l.lng!] as L.LatLngTuple)), { padding: [32, 32], maxZoom: 16 })
  }, [mapa, encuadreN])
  useEffect(() => {
    const l = lugaresRef.current.find((x) => x.id === elegido)
    if (l) mapa.flyTo([l.lat!, l.lng!], Math.max(mapa.getZoom(), 16), { duration: 0.5 })
  }, [mapa, elegido])
  // El contenedor cambia de tamaño (celular, panel lateral): volver a medir
  useEffect(() => {
    const observador = new ResizeObserver(() => mapa.invalidateSize({ pan: false }))
    observador.observe(mapa.getContainer())
    return () => observador.disconnect()
  }, [mapa])
  return null
}

const ICONO_PUNTO = L.divIcon({ className: '', html: '<div class="marcador-posicion"></div>', iconSize: [18, 18], iconAnchor: [9, 9] })

/** Para el diálogo: tocar el mapa (o arrastrar el punto) fija la ubicación; el círculo muestra el radio. */
export function ElegirPunto({ punto, radio, color, alCambiar, otros = [] }: {
  punto: { lat: number; lng: number } | null
  radio: number
  color: string
  alCambiar(p: { lat: number; lng: number }): void
  /** Paradas u otros puntos de referencia (p. ej. la parada que se está autorizando). */
  otros?: { lat: number; lng: number; etiqueta: string }[]
}) {
  const centro: L.LatLngExpression = punto ? [punto.lat, punto.lng] : otros[0] ? [otros[0].lat, otros[0].lng] : [-16.5, -68.13]
  return (
    <MapContainer center={centro} zoom={punto || otros.length ? 17 : 12} className="size-full" zoomSnap={0.5}>
      <TileLayer url={TEJAS} attribution={ATRIBUCION} maxZoom={19} />
      <Clic alClic={alCambiar} />
      {otros.map((o, i) => (
        <CircleMarker key={i} center={[o.lat, o.lng]} radius={7} pathOptions={{ color: '#fff', weight: 2, fillColor: '#ea580c', fillOpacity: 1 }}>
          <Tooltip direction="top" offset={[0, -6]} permanent>{o.etiqueta}</Tooltip>
        </CircleMarker>
      ))}
      {punto && (
        <>
          <Circle center={[punto.lat, punto.lng]} radius={radio} pathOptions={{ color, weight: 2, fillOpacity: 0.15 }} interactive={false} />
          <Marker
            position={[punto.lat, punto.lng]}
            icon={ICONO_PUNTO}
            draggable
            eventHandlers={{ dragend: (e) => { const p = (e.target as L.Marker).getLatLng(); alCambiar({ lat: p.lat, lng: p.lng }) } }}
          />
        </>
      )}
      <Seguir punto={punto} />
    </MapContainer>
  )
}

function Clic({ alClic }: { alClic(p: { lat: number; lng: number }): void }) {
  useMapEvents({ click: (e) => alClic({ lat: e.latlng.lat, lng: e.latlng.lng }) })
  return null
}

/** Si el punto llega de afuera (pegaron coordenadas), el mapa va hacia él. */
function Seguir({ punto }: { punto: { lat: number; lng: number } | null }) {
  const mapa = useMap()
  const clave = punto ? `${punto.lat.toFixed(5)},${punto.lng.toFixed(5)}` : ''
  useEffect(() => {
    mapa.invalidateSize({ pan: false })
    if (punto && !mapa.getBounds().pad(-0.2).contains([punto.lat, punto.lng])) mapa.setView([punto.lat, punto.lng], Math.max(mapa.getZoom(), 16))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapa, clave])
  return null
}
