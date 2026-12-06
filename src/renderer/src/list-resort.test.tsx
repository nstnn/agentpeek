import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { createSessionsStore } from './sessions-store'
import { fakeApi, NOW, session, snapshot } from '../test-support'

const at = (id: string, lastActivityAt: number) =>
  session(id, { summary: { ...session(id).summary, lastActivityAt } })

describe('list Re-sort', () => {
  async function mount() {
    const fake = fakeApi(snapshot([at('a', NOW - 1000), at('b', NOW - 2000)]))
    Object.defineProperty(window, 'agentpeek', { value: fake.api, configurable: true })
    const store = createSessionsStore(fake.api)
    store.setGrouping('status')
    store.setView('all')
    render(<App store={store} />)
    await userEvent.click(await screen.findByRole('option', { name: /^Synthetic b,/ }))
    const order = () =>
      screen.getAllByRole('option').map((row) => row.getAttribute('aria-label')?.split(',')[0])
    const resort = () => screen.queryByRole('button', { name: 'Order changed · Re-sort' })
    return { ...fake, store, order, resort }
  }

  it('offers Re-sort only while the held row is out of order, then keeps it selected', async () => {
    const f = await mount()
    expect(f.resort()).toBeNull()
    act(() => f.push(snapshot([at('a', NOW - 1000), at('b', NOW)])))
    expect(f.order()).toEqual(['Synthetic a', 'Synthetic b'])
    expect(f.resort()?.getAttribute('aria-keyshortcuts')).toBe('Meta+R')
    await userEvent.click(f.resort()!)
    expect(f.resort()).toBeNull()
    expect(f.order()).toEqual(['Synthetic b', 'Synthetic a'])
    expect(
      screen.getByRole('option', { name: /^Synthetic b,/ }).getAttribute('aria-selected')
    ).toBe('true')
    expect(document.activeElement?.classList.contains('list-scroll')).toBe(true)
  })

  it('re-sorts when the current view is chosen again', async () => {
    const f = await mount()
    act(() => f.push(snapshot([at('a', NOW - 1000), at('b', NOW)])))
    await userEvent.click(screen.getByRole('button', { name: 'All Sessions 2' }))
    expect(f.resort()).toBeNull()
    expect(f.order()).toEqual(['Synthetic b', 'Synthetic a'])
    expect(
      screen.getByRole('option', { name: /^Synthetic b,/ }).getAttribute('aria-selected')
    ).toBe('true')
  })
})
