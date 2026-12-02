import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Loader2Icon } from 'lucide-react'
import { createBrowserRouter, RouterProvider } from 'react-router'

import { Marco } from '@/components/marco/Marco'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Api, ApiError } from '@/lib/api'
import { AlmacenObservable, ProveedorSesion } from '@/lib/sesion'
import { ProveedorTema } from '@/lib/tema'
import { LoginPagina } from '@/paginas/LoginPagina'
import { NoEncontrada, Proximamente } from '@/paginas/Proximamente'
import { SECCIONES } from '@/secciones'

// Pantallas pesadas (p. ej. el mapa con Leaflet) se cargan recién al abrirlas
const InicioPagina = lazy(() => import('@/paginas/inicio/InicioPagina'))
const MapaPagina = lazy(() => import('@/paginas/mapa/MapaPagina'))
const TecnicosPagina = lazy(() => import('@/paginas/tecnicos/TecnicosPagina'))
const TecnicoPagina = lazy(() => import('@/paginas/tecnicos/TecnicoPagina'))
const AlertasPagina = lazy(() => import('@/paginas/alertas/AlertasPagina'))
const ConfiguracionPagina = lazy(() => import('@/paginas/configuracion/ConfiguracionPagina'))
const RevisionPagina = lazy(() => import('@/paginas/revision/RevisionPagina'))
const LugaresPagina = lazy(() => import('@/paginas/lugares/LugaresPagina'))
const LlamadasPagina = lazy(() => import('@/paginas/llamadas/LlamadasPagina'))

function Cargando() {
  return (
    <div className="flex h-full items-center justify-center text-muted-foreground">
      <Loader2Icon className="size-5 animate-spin" aria-label="Cargando" />
    </div>
  )
}

const diferida = (pantalla: ReactNode) => <Suspense fallback={<Cargando />}>{pantalla}</Suspense>

/** Secciones ya construidas (las demás muestran "en construcción"). */
const PANTALLAS: Record<string, ReactNode> = {
  '/': diferida(<InicioPagina />),
  '/mapa': diferida(<MapaPagina />),
  '/tecnicos': diferida(<TecnicosPagina />),
  '/alertas': diferida(<AlertasPagina />),
  '/revision': diferida(<RevisionPagina />),
  '/lugares': diferida(<LugaresPagina />),
  '/llamadas': diferida(<LlamadasPagina />),
  '/configuracion': diferida(<ConfiguracionPagina />),
}

const router = createBrowserRouter([
  { path: '/login', element: <LoginPagina /> },
  {
    element: <Marco />,
    children: [
      // Cada sección reemplaza su <Proximamente /> al construirse
      ...SECCIONES.map((s) => ({ path: s.ruta, element: PANTALLAS[s.ruta] ?? <Proximamente /> })),
      { path: '/tecnicos/:id', element: diferida(<TecnicoPagina />) },
      { path: '*', element: <NoEncontrada /> },
    ],
  },
])

function crearClienteConsultas() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Reintentar solo errores de red o del servidor (no 4xx: no cambiarían al repetir)
        retry: (intentos, error) =>
          intentos < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
        staleTime: 5_000,
      },
    },
  })
}

export default function App() {
  const [almacen] = useState(() => new AlmacenObservable())
  // En producción la API está en otro dominio (VITE_API_URL al compilar); en desarrollo, el proxy de Vite
  const [api] = useState(() => new Api(almacen, { base: import.meta.env.VITE_API_URL || undefined }))
  const [consultas] = useState(crearClienteConsultas)

  // Al cerrar sesión (o expirar) se borran los datos en memoria del administrador anterior
  useEffect(() => almacen.suscribir(() => {
    if (!almacen.leer()) consultas.clear()
  }), [almacen, consultas])

  return (
    <ProveedorTema>
      <ProveedorSesion almacen={almacen} api={api}>
        <QueryClientProvider client={consultas}>
          <TooltipProvider delayDuration={300}>
            <RouterProvider router={router} />
            <Toaster position="bottom-right" />
          </TooltipProvider>
        </QueryClientProvider>
      </ProveedorSesion>
    </ProveedorTema>
  )
}
