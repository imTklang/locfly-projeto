import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'

const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]
const DAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

function fmt(dateStr: string) {
  if (!dateStr) return ''
  const [y, m, d] = dateStr.split('-')
  return `${d}/${m}/${y}`
}

interface Props {
  startDate: string
  endDate: string
  minDate: string
  onStartChange: (d: string) => void
  onEndChange: (d: string) => void
}

export function DateRangePicker({ startDate, endDate, minDate, onStartChange, onEndChange }: Props) {
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState<'start' | 'end'>('start')
  const [viewYear, setViewYear] = useState(new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(new Date().getMonth())
  const [hover, setHover] = useState('')
  const [pos, setPos] = useState({ top: 0, left: 0 })

  const startRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      const t = e.target as Node
      if (
        startRef.current?.contains(t) ||
        endRef.current?.contains(t) ||
        popupRef.current?.contains(t)
      ) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [])

  function openFor(mode: 'start' | 'end') {
    const el = mode === 'start' ? startRef.current : endRef.current
    if (el) {
      const rect = el.getBoundingClientRect()
      setPos({ top: rect.bottom + window.scrollY + 8, left: rect.left + window.scrollX })
    }
    setPhase(mode)
    const pivot = mode === 'start' ? startDate : (endDate || startDate)
    if (pivot) {
      const d = new Date(pivot + 'T12:00:00')
      setViewYear(d.getFullYear())
      setViewMonth(d.getMonth())
    } else {
      const now = new Date()
      setViewYear(now.getFullYear())
      setViewMonth(now.getMonth())
    }
    setOpen(true)
  }

  function pickDay(dateStr: string) {
    if (phase === 'start') {
      onStartChange(dateStr)
      if (endDate && endDate <= dateStr) onEndChange('')
      setPhase('end')
    } else {
      if (!startDate || dateStr >= startDate) {
        onEndChange(dateStr)
        setOpen(false)
      } else {
        onStartChange(dateStr)
        onEndChange('')
      }
    }
  }

  function prevMonth() {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1) }
    else setViewMonth(m => m - 1)
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1) }
    else setViewMonth(m => m + 1)
  }

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
  const firstDay = new Date(viewYear, viewMonth, 1).getDay()
  const effectiveEnd = phase === 'end' && hover ? hover : endDate

  const cells: React.ReactNode[] = []
  for (let i = 0; i < firstDay; i++) cells.push(<div key={`e${i}`} />)

  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const disabled = ds < minDate || (phase === 'end' && !startDate)
    const isStart = ds === startDate
    const isEnd = ds === endDate
    const inRange = !!(startDate && effectiveEnd && ds > startDate && ds < effectiveEnd)
    const isToday = ds === minDate

    cells.push(
      <button
        key={d}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && pickDay(ds)}
        onMouseEnter={() => !disabled && setHover(ds)}
        onMouseLeave={() => setHover('')}
        className={[
          'flex items-center justify-center h-9 text-sm rounded-lg transition-all',
          disabled ? 'text-white/20 cursor-not-allowed' : 'cursor-pointer',
          isStart || isEnd
            ? 'bg-[#0070F3] text-white font-semibold hover:bg-[#005DD0]'
            : inRange
              ? 'bg-[#0070F3]/15 text-white rounded-none hover:bg-[#0070F3]/25'
              : !disabled
                ? 'hover:bg-white/10 text-white/80'
                : '',
          isToday && !isStart && !isEnd ? 'ring-1 ring-white/20' : '',
        ].filter(Boolean).join(' ')}
      >
        {d}
      </button>
    )
  }

  const fieldBase = 'flex items-center rounded-[1.5rem] px-4 py-3 transition-colors hover:bg-white/5 group border border-transparent hover:border-white/5 md:border-l border-white/5 cursor-pointer select-none'

  return (
    <>
      {/* Retirada */}
      <div ref={startRef} onClick={() => openFor('start')} className={`${fieldBase} ${open && phase === 'start' ? 'bg-white/5 !border-white/10' : ''}`}>
        <Calendar className="text-white/30 group-hover:text-[#0070F3] transition-colors mr-3 shrink-0" size={24} />
        <div className="flex flex-col flex-1 text-left min-w-0">
          <span className="mb-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50 group-hover:text-white/80 transition-colors">Retirada</span>
          <span className={`text-base font-medium truncate ${startDate ? 'text-white' : 'text-white/40'}`}>
            {startDate ? fmt(startDate) : 'DD/MM/AAAA'}
          </span>
        </div>
      </div>

      {/* Devolução */}
      <div ref={endRef} onClick={() => openFor('end')} className={`${fieldBase} ${open && phase === 'end' ? 'bg-white/5 !border-white/10' : ''}`}>
        <Calendar className="text-white/30 group-hover:text-[#0070F3] transition-colors mr-3 shrink-0" size={24} />
        <div className="flex flex-col flex-1 text-left min-w-0">
          <span className="mb-1 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50 group-hover:text-white/80 transition-colors">Devolução</span>
          <span className={`text-base font-medium truncate ${endDate ? 'text-white' : 'text-white/40'}`}>
            {endDate ? fmt(endDate) : 'DD/MM/AAAA'}
          </span>
        </div>
      </div>

      {/* Calendar popup — rendered via portal to escape stacking context */}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={popupRef}
              key="datepicker"
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.98 }}
              transition={{ duration: 0.15 }}
              style={{ top: pos.top, left: pos.left }}
              className="absolute z-[9999] w-[300px] rounded-2xl border border-white/10 bg-[#0d0d0d] shadow-2xl p-4"
            >
              {/* Phase tabs */}
              <div className="flex gap-2 mb-4">
                <button
                  type="button"
                  onClick={() => setPhase('start')}
                  className={`flex-1 text-center py-1.5 rounded-lg text-xs font-semibold transition-all ${phase === 'start' ? 'bg-[#0070F3]/20 text-[#0070F3]' : 'text-white/30 hover:text-white/60'}`}
                >
                  Retirada: {startDate ? fmt(startDate) : '–'}
                </button>
                <button
                  type="button"
                  onClick={() => startDate && setPhase('end')}
                  className={`flex-1 text-center py-1.5 rounded-lg text-xs font-semibold transition-all ${phase === 'end' ? 'bg-[#0070F3]/20 text-[#0070F3]' : 'text-white/30 hover:text-white/60'} ${!startDate ? 'cursor-not-allowed' : ''}`}
                >
                  Devolução: {endDate ? fmt(endDate) : '–'}
                </button>
              </div>

              {/* Month nav */}
              <div className="flex items-center justify-between mb-3">
                <button type="button" onClick={prevMonth} className="p-1.5 rounded-lg hover:bg-white/10 transition-colors text-white/40 hover:text-white">
                  <ChevronLeft size={16} />
                </button>
                <span className="text-sm font-semibold">{MONTHS_PT[viewMonth]} {viewYear}</span>
                <button type="button" onClick={nextMonth} className="p-1.5 rounded-lg hover:bg-white/10 transition-colors text-white/40 hover:text-white">
                  <ChevronRight size={16} />
                </button>
              </div>

              {/* Day names */}
              <div className="grid grid-cols-7 mb-1">
                {DAYS_PT.map(d => (
                  <div key={d} className="text-center text-[9px] font-semibold text-white/25 py-1">{d}</div>
                ))}
              </div>

              {/* Days grid */}
              <div className="grid grid-cols-7 gap-px">{cells}</div>

              <p className="text-center text-[10px] text-white/25 mt-3">
                {phase === 'start' ? 'Clique para selecionar a retirada' : 'Clique para selecionar a devolução'}
              </p>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </>
  )
}
