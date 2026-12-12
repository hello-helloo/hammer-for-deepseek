window.__ModuleLoader__.load({
  id: 'hammer-for-deepseek',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const VERSION = '1.0.0'
    const ENDPOINT = 'x-hammer'
    const PROBE_ENDPOINT = 'x-hammer-probe'
    const COOLDOWN_MS = 1800

    const CSS = `
.dsh-hmr { position: relative; display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; line-height: 1; color: var(--dsw-alias-label-secondary); }
.dsh-hmr__btn { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px 3px 6px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: transparent;
  color: inherit; font: inherit; line-height: 1; cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease; }
.dsh-hmr__btn:hover { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.dsh-hmr__btn:active { transform: translateY(1px); }
.dsh-hmr__btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dsh-hmr.is-hot .dsh-hmr__btn { border-color: var(--dsw-alias-border-l2); }
.dsh-hmr__icon { display: inline-flex; color: var(--dsw-alias-label-primary); }
.dsh-hmr__svg { display: block; }
.dsh-hmr__svg.is-swing { animation: dsh-hmr-swing 260ms ease-in-out; transform-origin: 68% 80%; }
.dsh-hmr__label { font-variant-numeric: tabular-nums; }
.dsh-hmr__spark { position: absolute; left: 9px; bottom: 100%; margin-bottom: 2px; pointer-events: none;
  font-size: 11px; font-weight: 600; color: var(--dsw-alias-state-warn-primary);
  animation: dsh-hmr-spark 620ms ease-out forwards; }
.dsh-hmr__status { font-size: 11px; }
.dsh-hmr__status.is-ok { color: var(--dsw-alias-state-success-primary); }
.dsh-hmr__status.is-fail { color: var(--dsw-alias-state-error-primary); }
.dsh-hmr__probe { font-size: 11px; opacity: 0.8; }
@keyframes dsh-hmr-swing {
  0% { transform: rotate(0deg); }
  38% { transform: rotate(-46deg); }
  66% { transform: rotate(14deg); }
  100% { transform: rotate(0deg); }
}
@keyframes dsh-hmr-spark {
  0% { opacity: 0; transform: translate(-50%, 3px) scale(0.7); }
  22% { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, -14px) scale(1.1); }
}
/* The whole page takes the hit: a short, small-amplitude quake. */
@keyframes dsh-hmr-quake {
  0%, 100% { transform: translate3d(0, 0, 0); }
  12% { transform: translate3d(-4px, 3px, 0); }
  28% { transform: translate3d(4px, -3px, 0); }
  44% { transform: translate3d(-3px, -2px, 0); }
  62% { transform: translate3d(3px, 2px, 0); }
  80% { transform: translate3d(-1px, 1px, 0); }
}
html.dsh-hmr-quake { animation: dsh-hmr-quake 300ms cubic-bezier(0.36, 0.07, 0.19, 0.97); }
@media (prefers-reduced-motion: reduce) {
  .dsh-hmr__svg.is-swing, .dsh-hmr__spark { animation-duration: 1ms; }
  html.dsh-hmr-quake { animation: none; }
}
`

    const STRINGS = {
      zh: {
        idle: '敲我',
        tooltip: '不开心就敲一下 —— DeepSeek 会知道',
        aria: '用小锤子敲 DeepSeek',
        sent: '已敲到',
        remembered: '已记下',
        failed: '没敲到',
        offline: '未连接',
      },
      en: {
        idle: 'whack',
        tooltip: 'Unhappy? Whack once — DeepSeek will know',
        aria: 'Whack DeepSeek with the little hammer',
        sent: 'delivered',
        remembered: 'noted',
        failed: 'missed',
        offline: 'offline',
      },
    }

    /** Impact sounds: one per swing, so the whack does not always answer the same way. */
    const ECHO_SINGLE = ['咚!', '铛!', '哐!', '嘭!', '咚……']
    const ECHO_BURST = ['连击!', '噼啪!', '哐当!', '咚咚咚!']

    /** Cumulative hits at which the hammer visibly loses a piece of itself. */
    const TIER_HITS = [20, 50, 100]
    const TIER_TEXT = ['', '裂了一道缝', '缠上胶带，半截柄', '只剩锤头了']
    /** Short mark appended to the count so the damage reads at a glance. */
    const DAMAGE_MARK = ['', ' 裂', ' 裂断', ' 残']

    const STORE_KEY = 'dsh-hmr.total'

    const pick = (list) => list[Math.floor(Math.random() * list.length)]

    function tierOf(hits) {
      let tier = 0
      for (const threshold of TIER_HITS) if (hits >= threshold) tier += 1
      return tier
    }

    function readStoredTotal() {
      try {
        const value = Number(globalThis.localStorage?.getItem(STORE_KEY))
        return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
      } catch {
        return 0
      }
    }

    function writeStoredTotal(hits) {
      try {
        globalThis.localStorage?.setItem(STORE_KEY, String(hits))
      } catch {
        // Private mode or a blocked storage: the count simply restarts.
      }
    }

    /** The hammer's drawing, damaged by how often it has been swung. */
    function HammerIcon({ damage }) {
      const parts = [
        h('rect', { key: 'head', x: '3.2', y: '4.4', width: '11.6', height: '5.6', rx: '2.1', fill: 'currentColor' }),
        h('rect', {
          key: 'handle',
          x: '10.4',
          y: '9.2',
          width: '3.2',
          height: damage >= 3 ? '5.2' : '11',
          rx: '1.6',
          fill: 'currentColor',
        }),
      ]
      const gap = 'var(--dsw-alias-bg-base)'
      if (damage >= 1) {
        parts.push(h('path', {
          key: 'crack',
          d: 'M6.2 4.7 L7.9 6.9 L6.8 7.6 L8.4 9.5',
          fill: 'none',
          stroke: gap,
          strokeWidth: '0.9',
          strokeLinecap: 'round',
        }))
      }
      if (damage >= 2) {
        parts.push(h('path', {
          key: 'crack2',
          d: 'M11.8 4.6 L10.9 7.3',
          fill: 'none',
          stroke: gap,
          strokeWidth: '0.8',
          strokeLinecap: 'round',
        }))
        parts.push(h('rect', {
          key: 'tape',
          x: '9.4',
          y: '13.4',
          width: '5.2',
          height: '2.2',
          rx: '0.7',
          fill: 'var(--dsw-alias-state-warn-primary)',
          opacity: '0.55',
        }))
      }
      if (damage >= 3) {
        parts.push(h('polygon', {
          key: 'bite',
          points: '14.8,4.4 14.8,7.6 12.2,5.4',
          fill: gap,
        }))
        parts.push(h('path', {
          key: 'break',
          d: 'M10.1 9.4 L13.9 9.4',
          stroke: gap,
          strokeWidth: '1',
          strokeLinecap: 'round',
        }))
      }
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: 15,
          height: 15,
          className: 'dsh-hmr__svg is-swing',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('g', { transform: 'rotate(-18 12 12)' }, parts),
      )
    }

    function connectionOf(ctx) {
      if (typeof ctx.get === 'function') {
        const found = ctx.get('connection')
        if (found) return found
      }
      return ctx.connection
    }

    /** Chinese copy by default, English when the page runs an English locale. */
    function pickStrings(ctx) {
      let id = ''
      if (typeof ctx.get === 'function') {
        const locale = ctx.get('locale')
        if (locale && typeof locale.getLocale === 'function') {
          try {
            id = String(locale.getLocale()?.id ?? '')
          } catch {
            id = ''
          }
        }
      }
      return id.toLowerCase().startsWith('en') ? STRINGS.en : STRINGS.zh
    }

    function makeHammer(ctx) {
      const strings = pickStrings(ctx)

      /** One round trip: the connection RPC first, then a plain same-origin POST. */
      async function callHost(endpoint, payload, timeoutMs) {
        const controller = typeof AbortController === 'function' ? new AbortController() : undefined
        const deadline = controller && timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : undefined
        const signal = controller && controller.signal
        const notes = []
        try {
          const connection = connectionOf(ctx)
          const call = connection && connection.rpc && connection.rpc.call
          if (!connection) notes.push('conn:none')
          else if (typeof call !== 'function') notes.push('rpc:none')
          else {
            try {
              const outcome = await call.apply(connection.rpc, ['/api', endpoint, payload, signal])
              if (outcome && typeof outcome === 'object' && Object.prototype.hasOwnProperty.call(outcome, 'ok')) {
                if (outcome.ok === true) return { value: outcome.value, via: 'rpc' }
                notes.push(`rpc:${(outcome.error && outcome.error.code) || 'fail'}`)
              } else if (outcome !== undefined && outcome !== null) {
                return { value: outcome, via: 'rpc' }
              } else {
                notes.push('rpc:empty')
              }
            } catch (error) {
              const code = (error && (error.code || error.status || error.name)) || 'throw'
              notes.push(`rpc:${code}`)
            }
          }

          if (typeof fetch !== 'function') {
            notes.push('fetch:none')
            return { error: notes.join(' · ') }
          }
          const rpcId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
          const response = await fetch(`/api/${endpoint}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload }),
            signal,
            credentials: 'same-origin',
          })
          if (!response.ok) {
            notes.push(`http:${response.status}`)
            return { error: notes.join(' · ') }
          }
          const body = await response.json()
          const result = body && body.result
          if (result && result.ok === true) return { value: result.value, via: 'fetch' }
          notes.push(`http:${(result && result.error && result.error.code) || 'fail'}`)
          return { error: notes.join(' · ') }
        } catch (error) {
          notes.push(`err:${String((error && error.message) || error).slice(0, 24)}`)
          return { error: notes.join(' · ') }
        } finally {
          if (deadline) clearTimeout(deadline)
        }
      }

      return function Hammer(props) {
        const sessionId = props && props.sessionId
        const [total, setTotal] = React.useState(0)
        const [swing, setSwing] = React.useState(0)
        const [echo, setEcho] = React.useState('咚!')
        const [status, setStatus] = React.useState(null)
        const [probe, setProbe] = React.useState(`${VERSION} · …`)

        const tierRef = React.useRef(0)
        const burst = React.useRef(0)
        const burstTimer = React.useRef(null)
        const clearTimer = React.useRef(null)
        const lastSent = React.useRef(0)
        const quakeTimer = React.useRef(null)
        const live = React.useRef(true)

        React.useEffect(() => () => {
          live.current = false
          if (burstTimer.current) clearTimeout(burstTimer.current)
          if (clearTimer.current) clearTimeout(clearTimer.current)
          if (quakeTimer.current) clearTimeout(quakeTimer.current)
          if (typeof document !== 'undefined') document.documentElement.classList.remove('dsh-hmr-quake')
        }, [])

        // The dent survives a page reload: the count is the hammer's history.
        React.useEffect(() => {
          const stored = readStoredTotal()
          if (stored > 0) {
            tierRef.current = tierOf(stored)
            setTotal((n) => (stored > n ? stored : n))
          }
        }, [])

        React.useEffect(() => {
          if (total > 0) writeStoredTotal(total)
        }, [total])

        // Ask the Host half which build is really loaded, and what it would send.
        React.useEffect(() => {
          let cancelled = false
          if (!sessionId) return () => { cancelled = true }
          void callHost(PROBE_ENDPOINT, { sessionId, probe: true }, 6000).then((res) => {
            if (cancelled) return
            if (res.error) {
              setProbe(`${VERSION} · ${res.error}`)
              return
            }
            const value = res.value || {}
            if (!value.v) {
              setProbe(`${VERSION} · ${res.via || '?'} · no-v`)
              return
            }
            const parts = [VERSION, String(value.v), `via=${res.via || '?'}`]
            parts.push(value.role ? `role=${value.role}` : 'NO-ROLE')
            if (value.keys) parts.push(value.keys)
            parts.push(`f:${value.followup === 'function' ? 'y' : 'n'}`)
            setProbe(parts.join(' · '))
          })
          return () => { cancelled = true }
        }, [sessionId])

        const settle = (kind, text) => {
          if (!live.current) return
          setStatus({ kind, text })
          if (clearTimer.current) clearTimeout(clearTimer.current)
          clearTimer.current = setTimeout(() => {
            if (live.current) setStatus(null)
          }, 2400)
        }

        const deliver = async (hits) => {
          if (!sessionId) {
            settle('fail', strings.failed)
            return
          }
          const res = await callHost(ENDPOINT, { sessionId, hits }, 8000)
          if (!res.value) {
            setProbe(res.error || 'send: no value')
            settle('fail', strings.failed)
            return
          }
          const value = res.value
          setProbe(`sent · ${String(value.v ?? '?')} · ${String(value.keys ?? '?')}`)
          const hostTotal = Number(value.total)
          if (Number.isFinite(hostTotal) && hostTotal > 0) {
            setTotal((n) => {
              if (hostTotal <= n) return n
              tierRef.current = Math.max(tierRef.current, tierOf(hostTotal))
              return hostTotal
            })
          }
          settle('ok', value.delivered === 'context' ? strings.remembered : strings.sent)
        }

        const flush = () => {
          burstTimer.current = null
          const hits = burst.current
          if (hits <= 0) return
          const wait = COOLDOWN_MS - (Date.now() - lastSent.current)
          if (wait > 0) {
            burstTimer.current = setTimeout(flush, wait)
            return
          }
          burst.current = 0
          lastSent.current = Date.now()
          void deliver(hits)
        }

        /** Shake the whole page: the impact should be felt, not just counted. */
        const quake = () => {
          if (typeof document === 'undefined') return
          const root = document.documentElement
          if (!root || !root.classList) return
          root.classList.remove('dsh-hmr-quake')
          // Reflow so a second click inside 300ms restarts the animation.
          void root.offsetWidth
          root.classList.add('dsh-hmr-quake')
          if (quakeTimer.current) clearTimeout(quakeTimer.current)
          quakeTimer.current = setTimeout(() => {
            if (typeof document !== 'undefined') document.documentElement.classList.remove('dsh-hmr-quake')
          }, 360)
        }

        const whack = () => {
          burst.current += 1
          const next = total + 1
          setTotal(next)
          setSwing((n) => n + 1)
          setEcho(burst.current >= 3 ? pick(ECHO_BURST) : pick(ECHO_SINGLE))
          setStatus(null)
          quake()
          const nextTier = tierOf(next)
          if (nextTier > tierRef.current) {
            tierRef.current = nextTier
            settle('ok', TIER_TEXT[nextTier])
          }
          if (burstTimer.current) clearTimeout(burstTimer.current)
          // First click goes out at once; later clicks inside the cooldown merge
          // into one batch, so the reaction starts on the same beat as the shake.
          flush()
        }

        const damage = tierOf(total)

        return h(
          'div',
          {
            className: `dsh-hmr${total > 0 ? ' is-hot' : ''}${damage > 0 ? ` is-battered is-damage-${damage}` : ''}`,
            title: probe || undefined,
          },
          h('style', null, CSS),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-hmr__btn',
              title: damage > 0 ? `${strings.tooltip} · ${TIER_TEXT[damage]}` : strings.tooltip,
              'aria-label': total > 0 ? `${strings.aria} (${total})` : strings.aria,
              onClick: whack,
            },
            h(
              'span',
              { key: `icon-${swing}`, className: 'dsh-hmr__icon' },
              h(HammerIcon, { damage }),
            ),
            h('span', { className: 'dsh-hmr__label' }, total > 0 ? `${total}${DAMAGE_MARK[damage]}` : strings.idle),
          ),
          probe
            ? h('span', { className: 'dsh-hmr__probe' }, probe)
            : null,
          swing > 0
            ? h('span', { key: `spark-${swing}`, className: 'dsh-hmr__spark', 'aria-hidden': 'true' }, echo)
            : null,
          status
            ? h('span', { className: `dsh-hmr__status is-${status.kind}`, role: 'status' }, status.text)
            : null,
        )
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const Hammer = makeHammer(ctx)
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
          { name: 'conversation.composer.dock', id: 'hammer', order: 9, label: '小锤子' },
          Hammer,
        )))
      },
    }
  },
})
