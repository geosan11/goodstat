import type { MouseEventHandler, ReactNode } from 'react'
import { Link } from 'react-router-dom'

type Common = {
  /** Visible label next to the arrow. Defaults to "Back". */
  label?: ReactNode
  /** Accessible name override; keeps existing test/screen-reader names stable. */
  'aria-label'?: string
  className?: string
  'data-testid'?: string
}

type Props = Common &
  (
    | { to: string; onClick?: never }
    | { to?: never; onClick: MouseEventHandler<HTMLButtonElement> }
  )

/** Shared, tactile back control for pages (Link via `to`) and modal steps (button via `onClick`). */
export function BackButton({ label = 'Back', className, to, onClick, ...rest }: Props) {
  const cls = ['back-btn', className].filter(Boolean).join(' ')
  const inner = (
    <>
      <svg className="back-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M15 18l-6-6 6-6" />
      </svg>
      <span>{label}</span>
    </>
  )
  if (to !== undefined) {
    return (
      <Link to={to} className={cls} aria-label={rest['aria-label']} data-testid={rest['data-testid']}>
        {inner}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onClick} className={cls} aria-label={rest['aria-label']} data-testid={rest['data-testid']}>
      {inner}
    </button>
  )
}
