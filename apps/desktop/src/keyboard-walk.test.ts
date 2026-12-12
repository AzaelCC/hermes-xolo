import { createContext, runInContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  CAPTURE_REST, formatWalkReport, isWalkStopPassing, parseWalkRoutes, READ_STOP, walkExitCode, withTimeout,
  type WalkRoute
} from './keyboard-walk'

describe('parseWalkRoutes', () => {
  it('has no routes when the variable is unset or empty', () => {
    expect(parseWalkRoutes(undefined)).toEqual([])
    expect(parseWalkRoutes('')).toEqual([])
    expect(parseWalkRoutes(' , , ')).toEqual([])
  })

  it('splits the comma-separated routes and gives each a leading slash', () => {
    expect(parseWalkRoutes('/,/sessions/demo/s1')).toEqual(['/', '/sessions/demo/s1'])
    expect(parseWalkRoutes('add-host, sessions/demo ')).toEqual(['/add-host', '/sessions/demo'])
  })
})

describe('isWalkStopPassing', () => {
  it('needs both a name and an indicator', () => {
    expect(isWalkStopPassing({ element: 'button', name: 'Send', indicator: 'ring' })).toBe(true)
    expect(isWalkStopPassing({ element: 'textarea', name: 'Message', indicator: 'edge' })).toBe(true)
    expect(isWalkStopPassing({ element: 'button', name: '', indicator: 'ring' })).toBe(false)
    expect(isWalkStopPassing({ element: 'button', name: '   ', indicator: 'ring' })).toBe(false)
    expect(isWalkStopPassing({ element: 'button', name: 'Send', indicator: null })).toBe(false)
    expect(isWalkStopPassing({ element: 'button', name: '', indicator: null })).toBe(false)
  })
})

describe('formatWalkReport', () => {
  const routes: WalkRoute[] = [
    {
      route: '/',
      stops: [
        { element: 'div[role="button"]', name: 'Studio Mac', indicator: 'ring' },
        { element: 'button', name: '', indicator: 'ring' },
        { element: 'input', name: 'Search hosts', indicator: null }
      ]
    },
    { route: '/sessions/demo/s1', stops: [] }
  ]

  it('reports every stop with its name and indicator, and counts the failures', () => {
    const report = formatWalkReport(routes)
    expect(report.text).toBe([
      '/',
      '  PASS  div[role="button"]  "Studio Mac"  ring',
      '  FAIL  button  ""  ring',
      '  FAIL  input  "Search hosts"  no indicator',
      '',
      '/sessions/demo/s1',
      '  FAIL  no focusable stops',
      '',
      '3 stops, 3 failed'
    ].join('\n'))
    expect(report.stops).toBe(3)
    expect(report.failures).toBe(3)
  })

  it('passes a walk where every stop is named and draws an indicator', () => {
    const report = formatWalkReport([{
      route: '/add-host',
      stops: [
        { element: 'input', name: 'Name', indicator: 'edge' },
        { element: 'button', name: 'Save', indicator: 'ring' }
      ]
    }])
    expect(report.failures).toBe(0)
    expect(report.stops).toBe(2)
    expect(report.text).toContain('PASS  input  "Name"  edge')
    expect(report.text.endsWith('2 stops, 0 failed')).toBe(true)
  })

  it('fails a route that produced no stop rather than passing it silently', () => {
    const report = formatWalkReport([{ route: '/', stops: [] }])
    expect(report.stops).toBe(0)
    expect(report.failures).toBe(1)
    expect(report.text).toContain('FAIL  no focusable stops')
    expect(report.text.endsWith('0 stops, 1 failed')).toBe(true)
  })

  it('uses the singular for a single stop', () => {
    const report = formatWalkReport([{
      route: '/',
      stops: [{ element: 'button', name: 'Send', indicator: 'ring' }]
    }])
    expect(report.text.endsWith('1 stop, 0 failed')).toBe(true)
  })
})

it.each([true, false])('requires a changed edge on the input or its designated container (marked: %s)', marked => {
  const parent = { hasAttribute: (name: string) => marked && name === 'data-xolo-focus-edge' }
  const input = {
    parentElement: parent,
    tagName: 'TEXTAREA',
    closest: () => null,
    getAttribute: (name: string) => name === 'aria-label' ? 'Message' : null,
    matches: () => false
  }
  const rest = { outlineStyle: 'none', borderTopColor: 'transparent', borderTopWidth: '0px', boxShadow: 'none' }
  const focused = { ...rest, borderTopColor: 'teal', borderTopWidth: '1px', boxShadow: 'teal 0px 0px 0px 1px' }
  let parentStyle = focused
  let inputStyle = rest
  const page = createContext({
    document: { querySelectorAll: () => [input], activeElement: input },
    getComputedStyle: (element: unknown) => element === parent ? parentStyle : inputStyle,
    MutationObserver: class { observe() {} },
    window: {}
  })

  runInContext(CAPTURE_REST, page)
  expect(runInContext(READ_STOP, page)).toMatchObject({ name: 'Message', indicator: null })

  parentStyle = rest
  runInContext(CAPTURE_REST, page)
  parentStyle = focused
  expect(runInContext(READ_STOP, page)).toMatchObject({ indicator: marked ? 'edge' : null })

  parentStyle = rest
  inputStyle = focused
  expect(runInContext(READ_STOP, page)).toMatchObject({ indicator: 'edge' })
})

describe('scroll containers', () => {
  const restStyle = (overflowY: string) => ({
    outlineStyle: 'none', outlineWidth: '0px', outlineColor: 'transparent',
    borderTopColor: 'transparent', borderTopWidth: '0px', boxShadow: 'none',
    overflowX: 'visible', overflowY
  })
  const focusedStyle = (overflowY: string) => ({
    ...restStyle(overflowY), outlineStyle: 'solid', outlineWidth: '2px',
    outlineColor: 'rgb(125, 196, 188)', outlineOffset: '2px'
  })

  function read(overflowY: string, scrollHeight: number): unknown {
    let style = restStyle(overflowY)
    const scroller = {
      parentElement: null,
      tagName: 'DIV',
      textContent: '',
      scrollHeight,
      clientHeight: 100,
      scrollWidth: 100,
      clientWidth: 100,
      closest: () => null,
      getAttribute: () => null,
      // No tabindex: Chromium makes it focusable on its own.
      matches: () => false
    }
    const page = createContext({
      // Honour the selector: only the all-elements query returns the scroller.
      document: {
        querySelectorAll: (query: string) => query === '*' ? [scroller] : [],
        activeElement: scroller
      },
      getComputedStyle: () => style,
      MutationObserver: class { observe() {} },
      window: {}
    })

    runInContext(CAPTURE_REST, page)
    style = focusedStyle(overflowY)
    return runInContext(READ_STOP, page)
  }

  it('captures one that overflows, so its focus ring counts', () => {
    expect(read('auto', 400)).toMatchObject({ element: 'div', indicator: 'ring' })
  })

  it('leaves one that cannot scroll without a snapshot, so it fails closed', () => {
    expect(read('auto', 100)).toMatchObject({ indicator: null })
  })

  it('captures a mounted scroller when added children make it overflow', () => {
    let style = restStyle('auto')
    // Mounted but not overflowing at capture time, so scrolls() leaves it alone.
    const scroller = {
      parentElement: null,
      nodeType: 1,
      tagName: 'DIV',
      textContent: '',
      scrollHeight: 100,
      clientHeight: 100,
      scrollWidth: 100,
      clientWidth: 100,
      closest: () => null,
      getAttribute: () => null,
      matches: () => false
    }
    let notify: ((records: unknown[]) => void) | undefined
    const page = createContext({
      document: {
        querySelectorAll: (query: string) => query === '*' ? [scroller] : [],
        activeElement: scroller
      },
      getComputedStyle: () => style,
      MutationObserver: class {
        constructor(callback: (records: unknown[]) => void) { notify = callback }
        observe(): void {}
      },
      Node: { ELEMENT_NODE: 1 },
      window: {}
    })

    runInContext(CAPTURE_REST, page)
    // A child grows the mounted scroller, so a record's target is the scroller itself.
    scroller.scrollHeight = 400
    notify?.([{ addedNodes: [], target: scroller }])
    style = focusedStyle('auto')
    expect(runInContext(READ_STOP, page)).toMatchObject({ element: 'div', indicator: 'ring' })
  })
})

describe('walkExitCode', () => {
  it('is 0 when nothing failed and 1 otherwise', () => {
    expect(walkExitCode({ text: '', stops: 2, failures: 0 })).toBe(0)
    expect(walkExitCode({ text: '', stops: 2, failures: 1 })).toBe(1)
  })
})

describe('withTimeout', () => {
  it('passes the work through and clears its timer', async () => {
    vi.useFakeTimers()
    try {
      await expect(withTimeout(Promise.resolve('done'), 1000)).resolves.toBe('done')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects when the work outlives the limit', async () => {
    vi.useFakeTimers()
    try {
      const work = new Promise<string>(() => {})
      const timed = withTimeout(work, 1000)
      const assertion = expect(timed).rejects.toThrow('did not finish within 1000 ms')
      await vi.advanceTimersByTimeAsync(1000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('passes the work’s rejection through', async () => {
    vi.useFakeTimers()
    try {
      await expect(withTimeout(Promise.reject(new Error('stuck')), 1000)).rejects.toThrow('stuck')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
