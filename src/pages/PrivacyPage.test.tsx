import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from '../App'
import { db } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('public privacy policy', () => {
  it('renders /privacy on direct load without signing in', async () => {
    window.history.pushState({}, '', '/privacy')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
    expect(screen.getByText(/Geosan NexGen Innovations/)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'geoflashsanni@gmail.com' })[0]).toHaveAttribute('href', 'mailto:geoflashsanni@gmail.com')
  })

  it('links to /privacy from the homepage and the sign-in page', async () => {
    window.history.pushState({}, '', '/')
    const { unmount } = render(<App />)
    expect(await screen.findByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
    unmount()
    window.history.pushState({}, '', '/auth')
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
  })
})
