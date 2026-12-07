import { runReplayScenario } from './replay-scenario'

declare const print: ((s: string) => void) | undefined
const out = (s: string) => (typeof print === 'function' ? print(s) : console.log(s))

runReplayScenario().then(
  r => {
    for (const line of r.log) out(line)
    out(r.ok ? 'REPLAY SCENARIO: PASS' : `REPLAY SCENARIO: FAIL got ${JSON.stringify(r.text)}`)
  },
  e => out(`REPLAY SCENARIO: ERROR ${String(e)}`)
)
