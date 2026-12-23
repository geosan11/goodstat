import { BrandMark } from './BrandMark'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { logError } from '../lib/errorTracker'

interface Props { children: ReactNode }
interface State { hasError: boolean }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void logError(error, { componentStack: info.componentStack?.slice(0, 800) }, 'fatal')
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-4 bg-bg px-6 text-center text-fg">
          <BrandMark className="h-16 w-16" />
          <h1 className="text-xl font-black">Something went wrong</h1>
          <p className="text-sm text-muted">
            Your logged stats are safely stored on this device. Reload to continue.
          </p>
          <button
            type="button"
            className="btn min-h-11"
            onClick={() => window.location.reload()}
          >
            Reload goodStat
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
