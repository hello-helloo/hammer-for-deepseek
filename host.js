/**
 * Host half of the hammer.
 *
 * The Host half exists to make a whack explain itself when it misses:
 *   - delivery waits for `followup` and falls back to `inject` when the wake-up
 *     is refused (for example while a turn is still running);
 *   - every rejection answers with a readable code instead of a bare status;
 *   - `/hammer diag` prints what this process can see;
 *   - `host-state.json` next to this file is rewritten after every event, so a
 *     reader outside the process can see the live version, routes and the last
 *     request without touching the browser. It is runtime state, not source:
 *     `.gitignore` keeps it out of the repository.
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const VERSION = '1.0.0'
const MAX_HITS = 20

/** One channel for every Client build; each also answers a `-probe` diagnostic. */
const CHANNELS = ['x-hammer']

const STATE_FILE = new URL('./host-state.json', import.meta.url)

const LOOPBACK_HOST = /^(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/i

function isLoopbackAuthority(authority) {
  if (typeof authority !== 'string' || authority.length === 0) return false
  let url
  try {
    url = new URL(`http://${authority}`)
  } catch {
    return false
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return false
  return LOOPBACK_HOST.test(url.hostname.replace(/\.$/, ''))
}

/** Only the local page may whack; the carrier has already checked the credential. */
function isLoopbackRequest(request) {
  const host = request.headers.get('host')
  if (!isLoopbackAuthority(host)) return { ok: false, why: `host:${String(host).slice(0, 40)}` }
  const origin = request.headers.get('origin')
  if (origin === null) return { ok: true }
  try {
    const url = new URL(origin)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, why: `proto:${url.protocol}` }
    if (!isLoopbackAuthority(url.host)) return { ok: false, why: `origin:${url.host.slice(0, 40)}` }
    return { ok: true }
  } catch {
    return { ok: false, why: `origin-parse:${String(origin).slice(0, 40)}` }
  }
}

function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/** One `ConnectionRpcHandlerResult` envelope, as the `/api` carrier expects it. */
function reply(rpcId, result) {
  return Response.json({ type: 'server-response', rpcId, result })
}

/** `/hammer 3`, `3 下`, `hits: 3` — anything with one number counts that many. */
function normalizeHits(rawInput) {
  const match = /(\d+)/.exec(String(rawInput ?? ''))
  const value = match ? Number(match[1]) : 1
  if (!Number.isFinite(value) || value < 1) return 1
  return Math.min(Math.trunc(value), MAX_HITS)
}

/** A short, single-line reason usable inside an error code. */
function short(error) {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.replace(/\s+/g, ' ').slice(0, 80)
}

function hitText(hits, total, mode) {
  const body = hits === 1 ? '1 下' : `${hits} 下`
  const count = total > hits ? `（这次会话累计 ${total} 下）` : ''
  const opening = `🔨 咚！用户刚刚用小锤子敲了你 ${body}${count}。`
  if (mode === 'quiet') {
    return `${opening}\n\n（「小锤子」插件：他/她现在不开心。请在接下来的回答里留意这一点。）`
  }
  return `${opening}\n\n（这是「小锤子」插件代用户发出的敲击。他/她此刻不满意——用一句话回应这次敲击，然后说明你接下来会怎么改；不要把它当成一个新任务。）`
}

function buildMessage(hits, total, mode, rpcId) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: hitText(hits, total, mode) }],
    source: { kind: 'user', ...rpcId === undefined ? {} : { rpcId } },
  }
}

/**
 * @param {import('cordis').Context} ctx
 * @param {{ mode?: 'nudge' | 'quiet' } | undefined} config
 */
export function apply(ctx, config) {
  const mode = config?.mode === 'quiet' ? 'quiet' : 'nudge'
  console.warn(`[hammer-for-deepseek] ${VERSION} host half active (mode=${mode})`)

  /** Session id -> lifetime hits, kept only in this process. */
  const totals = new Map()
  /** Last few problems, newest last. */
  const problems = []
  /** Endpoints whose route registration threw. */
  const brokenRoutes = []
  let routeCount = 0
  let requests = 0
  let probes = 0

  /** Everything a reader outside this process may want to know. */
  const state = {
    v: VERSION,
    mode,
    at: null,
    routeCount: 0,
    brokenRoutes: [],
    problems: [],
    requests: 0,
    probes: 0,
    lastRequest: null,
    lastOutcome: null,
    lastProbe: null,
    sessions: [],
    commands: false,
    connection: false,
  }

  function flush() {
    state.at = new Date().toISOString()
    state.routeCount = routeCount
    state.brokenRoutes = [...brokenRoutes]
    state.problems = [...problems]
    state.requests = requests
    state.probes = probes
    try {
      writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)
    } catch (error) {
      console.warn(`[dsh-hammer] cannot write state file: ${String(error)}`)
    }
  }

  function note(where, text) {
    problems.push(`${new Date().toISOString().slice(11, 19)} ${where}: ${text}`.slice(0, 200))
    if (problems.length > 8) problems.shift()
  }

  function liveAgent(sessionId) {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    if (!agents) return { failure: failure('hammer/no-agents', 'The Agent registry is not available.') }
    if (!sessionId) return { failure: failure('hammer/no-session', 'No Session was named by the page.') }
    const agent = agents.get(sessionId)
    if (!agent) {
      const known = typeof agents.list === 'function' ? agents.list().map((a) => String(a.id).slice(0, 8)) : []
      return {
        failure: failure(
          `hammer/no-agent: ${String(sessionId).slice(0, 12)} (live: ${known.slice(0, 6).join(',') || 'none'})`,
          'This Session has no live Agent yet; open the Session and try again.',
        ),
      }
    }
    return { agent }
  }

  /**
   * The one place a whack becomes session input.
   * `followup` wakes the model; `inject` only queues into the context, so it is
   * the fallback when a wake-up is refused.
   */
  async function sendWhack(agent, hits, rpcId) {
    if (!agent || typeof agent.id !== 'string') return { error: '找不到这次会话的 Agent。' }
    const total = (totals.get(agent.id) ?? 0) + hits
    const message = buildMessage(hits, total, mode, rpcId)
    if (message.role !== 'user' || typeof message.id !== 'string' || message.content.length === 0) {
      return { error: '消息构造失败，已拒绝发送。' }
    }

    const notes = []
    const order = mode === 'quiet'
      ? [['inject', typeof agent.inject], ['followup', typeof agent.followup]]
      : [['followup', typeof agent.followup], ['inject', typeof agent.inject]]

    for (const [name, kind] of order) {
      if (kind !== 'function') {
        notes.push(`${name}:absent`)
        continue
      }
      try {
        await agent[name](message)
        totals.set(agent.id, total)
        state.sessions = [...totals.keys()].map((id) => String(id).slice(0, 12))
        return { total, delivered: name === 'followup' ? 'nudge' : 'context', note: notes.join('|') }
      } catch (error) {
        notes.push(`${name}:${short(error)}`)
        note(`send/${name}`, short(error))
      }
    }

    notes.push(`agent.status=${String(agent.status ?? '?')}`)
    return { error: notes.join(' | '), total: total - hits }
  }

  function agentFacts(agent) {
    if (!agent) return 'none'
    const names = ['followup', 'inject', 'id', 'status']
    return names.map((n) => `${n}=${typeof agent[n] === 'function' ? 'fn' : String(agent[n] ?? 'undefined')}`).join(' ')
  }

  function diagText(agent) {
    return [
      `${VERSION} · mode=${mode}`,
      `agent: ${agentFacts(agent)}`,
      `routes: ${routeCount} ok, ${brokenRoutes.length} broken${brokenRoutes.length ? ` (${brokenRoutes.join(',')})` : ''}`,
      `problems: ${problems.length ? problems.join(' ;; ') : 'none'}`,
    ].join('\n')
  }

  function probe(payload) {
    probes += 1
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
    const sample = buildMessage(1, 1, mode, 'probe')
    const { agent, failure: problem } = liveAgent(sessionId)
    state.lastProbe = {
      at: new Date().toISOString(),
      sessionId: String(sessionId).slice(0, 12),
      agent: agentFacts(agent),
      problem: problem ? problem.error.code : null,
    }
    flush()
    return {
      ok: true,
      value: {
        v: VERSION,
        mode,
        keys: Object.keys(sample).join('+'),
        role: String(sample.role),
        channels: CHANNELS.join(','),
        followup: typeof agent?.followup,
        inject: typeof agent?.inject,
        status: agent?.status ?? 'no-agent',
        routes: routeCount,
        broken: brokenRoutes.join(','),
        problems: problems.join(' ;; '),
      },
    }
  }

  async function deliver(payload, rpcId) {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
    state.lastRequest = {
      at: new Date().toISOString(),
      sessionId: String(sessionId).slice(0, 12),
      hits: payload?.hits,
      rpcId,
    }
    const { agent, failure: problem } = liveAgent(sessionId)
    if (problem) {
      note('deliver', problem.error.code)
      state.lastOutcome = { at: new Date().toISOString(), ok: false, error: problem.error.code }
      flush()
      return problem
    }
    const hits = normalizeHits(payload?.hits)
    const outcome = await sendWhack(agent, hits, rpcId)
    if (outcome.error) {
      state.lastOutcome = { at: new Date().toISOString(), ok: false, error: outcome.error }
      flush()
      return failure(`hammer/failed: ${outcome.error}`.slice(0, 180), outcome.error)
    }
    state.lastOutcome = {
      at: new Date().toISOString(),
      ok: true,
      delivered: outcome.delivered,
      hits,
      total: outcome.total,
      note: outcome.note || null,
    }
    flush()
    return { ok: true, value: { delivered: outcome.delivered, hits, total: outcome.total, v: VERSION } }
  }

  // 1. Browser halves of every version reach the same delivery code.
  //
  // `connection` and `commands` are not guaranteed to exist when a bundle row is
  // applied — when one shows up a moment later, every route below would silently
  // never exist (that is how this plugin once loaded with 0 routes and 0
  // commands). So attach lazily and keep retrying until both services answer.
  const disposal = []
  let routeAttached = false
  let commandsAttached = false

  function attachRoutes(connection) {
    if (routeAttached) return
    routeAttached = true
    state.connection = true
    {
      const disposers = []
      for (const channel of CHANNELS) {
        for (const endpoint of [channel, `${channel}-probe`]) {
          const isProbe = endpoint.endsWith('-probe')
          try {
            const dispose = connection.fetch.register({
              path: `/api/${endpoint}`,
              methods: ['POST'],
              requestBody: 'buffered',
              async fetch(request) {
                requests += 1
                const local = isLoopbackRequest(request)
                if (!local.ok) {
                  note(`route/${endpoint}`, `not-local ${local.why}`)
                  flush()
                  return reply('unknown', failure(`hammer/not-local: ${local.why}`))
                }
                if (request.method !== 'POST') {
                  note(`route/${endpoint}`, `method ${request.method}`)
                  flush()
                  return reply('unknown', failure(`hammer/method: ${request.method}`))
                }

                const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
                if (contentType !== 'application/json') {
                  note(`route/${endpoint}`, `content-type ${String(contentType).slice(0, 32)}`)
                  flush()
                  return reply('unknown', failure(`hammer/content-type: ${String(contentType).slice(0, 32)}`))
                }

                let message
                try {
                  message = await request.json()
                } catch {
                  note(`route/${endpoint}`, 'body not JSON')
                  flush()
                  return reply('unknown', failure('hammer/bad-json'))
                }

                const rpcId = typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request'
                if (!message || message.type !== 'client-request' || message.method !== endpoint
                  || message.payload === undefined) {
                  const why = `type=${String(message?.type)} method=${String(message?.method)}`
                  note(`route/${endpoint}`, `bad-request ${why}`)
                  flush()
                  return reply(rpcId, failure(`hammer/bad-request: ${why}`))
                }

                try {
                  if (isProbe) return reply(rpcId, probe(message.payload))
                  return reply(rpcId, await deliver(message.payload, rpcId))
                } catch (error) {
                  note(`route/${endpoint}`, short(error))
                  state.lastOutcome = { at: new Date().toISOString(), ok: false, error: `threw: ${short(error)}` }
                  flush()
                  return reply(rpcId, failure(`hammer/threw: ${short(error)}`))
                }
              },
            })
            routeCount += 1
            disposers.push(dispose)
          } catch (error) {
            brokenRoutes.push(`${endpoint} ${short(error)}`)
            console.warn(`[hammer-for-deepseek] route ${endpoint} not registered: ${String(error)}`)
          }
        }
      }
      flush()
      for (const dispose of disposers) disposal.push(dispose)
    }
  }

  // 2. A slash command that needs no browser half at all.
  function attachCommands(commands) {
    if (commandsAttached) return
    commandsAttached = true
    state.commands = true
    disposal.push(commands.register({
      name: 'hammer',
      description: '用小锤子敲 DeepSeek 一下，把这次不满送进当前会话（可写 /hammer 3；/hammer diag 看诊断）',
      input: { hint: '次数 / diag' },
      handler: async ({ agent, rawInput }) => {
        const word = String(rawInput ?? '').trim().toLowerCase()
        if (word.startsWith('diag') || word === '?') return { kind: 'success', text: diagText(agent) }
        const hits = normalizeHits(rawInput)
        const outcome = await sendWhack(agent, hits, undefined)
        if (outcome.error) return { kind: 'error', text: `🔨 没敲到（${VERSION}）：${outcome.error}` }
        const via = outcome.delivered === 'nudge' ? 'followup' : 'inject'
        const suffix = outcome.total > hits ? ` · 累计 ${outcome.total} 下` : ''
        return { kind: 'success', text: `🔨 敲了 ${hits} 下（${VERSION} · ${via}${suffix}）` }
      },
    }))
  }

  // 3. Attach what is already present, then keep polling for the rest.
  let attempts = 0
  let timer
  function tryAttach() {
    timer = undefined
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
    if (connection && typeof connection.fetch?.register === 'function') attachRoutes(connection)
    const commands = typeof ctx.get === 'function' ? ctx.get('commands') : undefined
    if (commands && typeof commands.register === 'function') attachCommands(commands)
    flush()
    if (routeAttached && commandsAttached) return
    if (attempts++ > 300) {
      note('init', `gave up waiting: routes=${routeAttached} commands=${commandsAttached}`)
      flush()
      return
    }
    timer = setTimeout(tryAttach, 200)
  }
  tryAttach()

  ctx.effect(() => () => {
    if (timer) clearTimeout(timer)
    for (const dispose of disposal) {
      try {
        void dispose()
      } catch {
        // A service that is already gone needs no cleanup.
      }
    }
    totals.clear()
    problems.length = 0
    flush()
  })
}
