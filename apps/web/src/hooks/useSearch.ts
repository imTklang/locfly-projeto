import { useState, useEffect, useRef } from 'react'

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000'

export interface CarOffer {
  id: string
  provider: string
  model: string
  category: string
  price: number
  transmission: string | null
  hasAC: boolean | null
  seats: number | null
  deepLink: string
  imageUrl: string | null
}

interface SearchParams {
  location: string
  startDate: string
  endDate: string
}

export interface SearchState {
  data: CarOffer[]
  isLoading: boolean
  error: Error | null
  loadedProviders: string[]
}

export function useSearch(params: SearchParams): SearchState {
  const { location, startDate, endDate } = params
  const enabled = !!(location && startDate && endDate)

  const [data, setData] = useState<CarOffer[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [loadedProviders, setLoadedProviders] = useState<string[]>([])

  const keyRef = useRef('')
  const esRef = useRef<EventSource | null>(null)

  useEffect(() => {
    if (!enabled) return

    const key = `${location}|${startDate}|${endDate}`
    if (keyRef.current === key) return
    keyRef.current = key

    // Close any previous connection
    esRef.current?.close()

    setData([])
    setIsLoading(true)
    setError(null)
    setLoadedProviders([])

    const q = new URLSearchParams({ location, startDate, endDate })
    const es = new EventSource(`${API}/api/search/stream?${q}`)
    esRef.current = es

    es.onmessage = (e: MessageEvent) => {
      try {
        const msg = JSON.parse(e.data as string) as {
          type: string
          provider?: string
          offers?: CarOffer[]
          total?: number
        }

        if (msg.type === 'partial' && msg.offers) {
          setData(prev =>
            [...prev, ...msg.offers!].sort((a, b) => a.price - b.price)
          )
          if (msg.provider) {
            setLoadedProviders(prev => [...prev, msg.provider!])
          }
        } else if (msg.type === 'cached' && msg.offers) {
          setData(msg.offers.sort((a, b) => a.price - b.price))
          setLoadedProviders(['LOCALIZA', 'MOVIDA', 'UNIDAS', 'FOCO'])
        } else if (msg.type === 'done') {
          setIsLoading(false)
          es.close()
        }
      } catch { /* malformed frame — ignore */ }
    }

    es.onerror = () => {
      setIsLoading(false)
      setError(new Error('Erro ao buscar ofertas'))
      es.close()
    }

    return () => {
      es.close()
      esRef.current = null
      keyRef.current = ''
    }
  }, [location, startDate, endDate, enabled])

  return { data, isLoading, error, loadedProviders }
}
