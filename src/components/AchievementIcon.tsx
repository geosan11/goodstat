import type { AchievementIconName } from '../lib/achievements'

const baseProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  focusable: 'false' as const,
}

export function AchievementIcon({ name, className = 'h-5 w-5' }: { name: AchievementIconName; className?: string }) {
  switch (name) {
    case 'basketball':
      return (
        <svg className={className} {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M4.2 8.5c3.2 1.2 6.1 1.2 9.4 0M10.4 15.5c3.2-1.2 6.2-1.2 9.4 0M12 3v18M3.3 12h17.4" />
        </svg>
      )
    case 'flame':
      return (
        <svg className={className} {...baseProps}>
          <path d="M12 3c2.5 2.7 5 5.4 5 9a5 5 0 1 1-10 0c0-1.9.8-3.7 2.2-5.2.3 1.4 1 2.2 1.8 2.4C10.5 6.8 11 4.8 12 3z" />
        </svg>
      )
    case 'trophy':
      return (
        <svg className={className} {...baseProps}>
          <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z" />
          <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
        </svg>
      )
    case 'target':
      return (
        <svg className={className} {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.5" fill="currentColor" />
        </svg>
      )
    case 'sparkles':
      return (
        <svg className={className} {...baseProps}>
          <path d="M12 3l1.8 4.6L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.9L12 3z" />
          <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
        </svg>
      )
    case 'shield':
      return (
        <svg className={className} {...baseProps}>
          <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" />
        </svg>
      )
    case 'hand':
      return (
        <svg className={className} {...baseProps}>
          <path d="M18 11V6a1.5 1.5 0 0 0-3 0v3M15 9V5a1.5 1.5 0 0 0-3 0v4M12 9V6a1.5 1.5 0 0 0-3 0v5M9 11V8a1.5 1.5 0 0 0-3 0v6a6 6 0 0 0 12 0v-3z" />
        </svg>
      )
    case 'zap':
      return (
        <svg className={className} {...baseProps}>
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
        </svg>
      )
    case 'compass':
      return (
        <svg className={className} {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
        </svg>
      )
    case 'crown':
      return (
        <svg className={className} {...baseProps}>
          <path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18z" />
        </svg>
      )
    case 'medal':
      return (
        <svg className={className} {...baseProps}>
          <circle cx="12" cy="14" r="5" />
          <path d="M8.5 3h7l-1.5 6h-4L8.5 3z" />
        </svg>
      )
    case 'star':
    default:
      return (
        <svg className={className} {...baseProps}>
          <polygon points="12 3 14.9 8.9 21.4 9.8 16.7 14.4 17.8 20.9 12 17.8 6.2 20.9 7.3 14.4 2.6 9.8 9.1 8.9 12 3" />
        </svg>
      )
  }
}

