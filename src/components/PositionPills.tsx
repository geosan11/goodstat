import { GAME_POSITIONS } from '../lib/gamePosition'

/** Optional one-tap position (1–5) picker: tap again to clear. */
export function PositionPills({ value, onChange, label = 'Position today (optional)' }: {
  value: number | null
  onChange: (v: number | null) => void
  label?: string
}) {
  return (
    <div className="space-y-2" data-testid="position-pills">
      <span className="block text-xs font-semibold text-muted">{label}</span>
      <div className="grid grid-cols-5 gap-2" role="group" aria-label={label}>
        {GAME_POSITIONS.map((p) => {
          const on = value === p.value
          return (
            <button
              key={p.value}
              type="button"
              aria-pressed={on}
              aria-label={'Position ' + p.label}
              onClick={() => onChange(on ? null : p.value)}
              className={'flex min-h-11 flex-col items-center justify-center rounded-xl border py-1.5 text-sm font-bold leading-tight transition-colors '
                + (on ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}
            >
              <span>{p.value}</span>
              <span className={'text-[10px] font-semibold ' + (on ? 'opacity-80' : 'text-muted')}>{p.short}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
