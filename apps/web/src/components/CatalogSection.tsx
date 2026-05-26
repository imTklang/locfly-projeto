import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CarOfferCard } from './CarOfferCard'
import type { CarOffer } from '../hooks/useSearch'

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000'

const PROVIDERS = ['Todos', 'MOVIDA', 'UNIDAS', 'FOCO', 'LOCALIZA'] as const

export function CatalogSection() {
  const [active, setActive] = useState<string>('Todos')

  const { data, isLoading, isError } = useQuery<CarOffer[]>({
    queryKey: ['catalog'],
    queryFn: async () => {
      const res = await fetch(`${API}/api/catalog`)
      if (!res.ok) throw new Error('Falha ao carregar catálogo')
      return res.json() as Promise<CarOffer[]>
    },
    staleTime: 30 * 60 * 1000,
    retry: 1,
  })

  const displayed = data?.filter(c => active === 'Todos' || c.provider === active) ?? []

  return (
    <section id="catalog" className="relative z-10 px-6 py-16 md:px-12 lg:px-24">
      <div className="mx-auto max-w-7xl">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="text-3xl md:text-4xl font-bold">
              Frota disponível <span className="text-white/40 font-light">agora</span>
            </h2>
            {data && (
              <p className="text-white/40 text-sm mt-1">
                {data.length} carros · 4 locadoras
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {PROVIDERS.map(p => (
              <button
                key={p}
                onClick={() => setActive(p)}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold border transition-all ${
                  active === p
                    ? 'bg-[#0070F3] border-[#0070F3] text-white'
                    : 'border-white/10 text-white/50 hover:text-white hover:border-white/30'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Loading skeletons */}
        {isLoading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="rounded-2xl border border-white/10 bg-white/5 overflow-hidden animate-pulse">
                <div className="h-44 bg-white/5" />
                <div className="p-4 space-y-3">
                  <div className="h-4 bg-white/5 rounded w-3/4" />
                  <div className="h-3 bg-white/5 rounded w-1/2" />
                  <div className="h-8 bg-white/5 rounded mt-4" />
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Error */}
        {isError && (
          <p className="text-center text-white/30 py-12">
            Não foi possível carregar os carros. Tente novamente mais tarde.
          </p>
        )}

        {/* Grid */}
        {!isLoading && !isError && (
          displayed.length === 0 ? (
            <p className="text-center text-white/30 py-12">Nenhum carro disponível no momento.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {displayed.map(offer => (
                <CarOfferCard key={offer.id} offer={offer} days={7} />
              ))}
            </div>
          )
        )}
      </div>
    </section>
  )
}
