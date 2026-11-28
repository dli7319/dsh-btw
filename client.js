/**
 * Browser half of the `/btw` bundle.
 *
 * Two cooperating pieces:
 *
 * - A client **command row** (`ctx.commandUi.register`) named `btw`. Client
 *   command rows own their slash-menu icon (Host command descriptors do not),
 *   so `/btw` appears beside Compact/Permission/Model/Export with a Side Chat
 *   glyph and a description. The row's bare action primes the composer with
 *   `/btw ` and returns focus there.
 * - An **invisible slash source** (`ctx.inputTriggers.registerSource`) that
 *   publishes no menu candidates but owns the argument grammar: Space on
 *   `/btw` enters command mode with a claim, and Enter on `/btw <question>`
 *   runs the side-question flow directly. Nothing is sent to the main model,
 *   and no command lifecycle is logged in the main conversation.
 *
 * The flow itself mirrors Antigravity's `/btw`: create an EMPTY
 * DSH-better-sidebar Side Chat thread seeded with the current conversation,
 * mark it as a btw side session before the first prompt (so the Host's
 * `btw:side-session` system prompt applies to the very first request), send
 * the question there, and open its tab in the right sidebar.
 */
window.__ModuleLoader__.load({
  id: '@david18284/dsh-btw',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement

    /** Authenticated RPC channel shared with index.js. */
    const CHANNEL = '/btw'
    /** DSH-better-sidebar's Side Chat tab type. */
    const SIDE_CHAT_TAB = 'sidechat'
    /** Label length DSH-better-sidebar uses for its thread rows (`Side: …`). */
    const LABEL_MAX_CHARS = 48
    const LABEL_PREFIX = 'Side: '

    /** Composer hint and refusal copy for the argument grammar. */
    const HINT = '<question>'
    const USAGE = 'Usage: /btw <question> — asks the question in a side thread in the sidebar.'

    /**
     * Side Chat glyph, 14px like the neighbouring command icons.
     * @param {{ size?: number }} props - icon size from the menu row.
     * @returns {import('react').ReactElement} the SVG icon.
     */
    function BtwIcon({ size = 14 }) {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
      }, [
        h('path', {
          key: 'bubble',
          d: 'M2.4 3.1h11.2v6.6H8.3L5 12.4V9.7H2.4z',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', {
          key: 'lines',
          d: 'M5.1 6.1h5.8M5.1 8h3.4',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
        }),
      ])
    }

    /**
     * Resolve one DSH-better-sidebar host route under the page's own base, so
     * a reverse-proxied GUI (and the desktop shell) keeps its prefix.
     * @param {string} path - route such as `sidebar/api/sidechat.start`.
     * @returns {string} the absolute URL.
     */
    function sidebarRoute(path) {
      return new URL(path.replace(/^\/+/u, ''), document.baseURI).href
    }

    /**
     * Call one DSH-better-sidebar JSON API method.
     * @param {string} method - wire method name.
     * @param {Record<string, unknown>} payload - request body.
     * @returns {Promise<any>} the envelope's `value`.
     * @throws {Error} when transport or the plugin's error envelope fails.
     */
    async function sidebarCall(method, payload) {
      const response = await fetch(sidebarRoute(`sidebar/api/${method}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const parsed = await response.json().catch(() => null)
      if (!response.ok || parsed === null || parsed.ok !== true) {
        const message = parsed !== null && parsed.error !== null && typeof parsed.error?.message === 'string'
          ? parsed.error.message
          : `HTTP ${response.status}`
        throw new Error(`sidebar ${method} failed: ${message}`)
      }
      return parsed.value
    }

    /**
     * Build the tab/thread label for one question.
     * @param {string} question - the user's side question.
     * @returns {string} a `Side: …` label within the plugin's label budget.
     */
    function labelOf(question) {
      const flat = question.replace(/\s+/gu, ' ').trim()
      const max = Math.max(1, LABEL_MAX_CHARS - LABEL_PREFIX.length)
      return `${LABEL_PREFIX}${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}`
    }

    /**
     * The sidebar scope for one session (`sessionId` + known cwd).
     * @param {any} ctx - client plugin context.
     * @param {string} sessionId - target session id.
     * @returns {{ sessionId: string, cwd?: string }} the scope.
     */
    function scopeOf(ctx, sessionId) {
      let cwd
      try {
        const summary = ctx.get('sessions')?.list.getSnapshot().byId[sessionId]
        if (typeof summary?.cwd === 'string' && summary.cwd !== '') cwd = summary.cwd
      } catch {
        // A hydrating list row is fine: the host prefers its own session header.
      }
      return { sessionId, ...(cwd === undefined ? {} : { cwd }) }
    }

    /**
     * The session-scoped composer facade, when the session is retained.
     * @param {any} ctx - client plugin context.
     * @param {string} sessionId - target session id.
     * @returns {any} the `SessionInput` facade, or undefined.
     */
    function inputFor(ctx, sessionId) {
      try {
        const scope = ctx.get('sessions')?.scope?.(sessionId)
        if (scope === undefined) return undefined
        return ctx.get('conversation')?.input?.for(scope)
      } catch {
        return undefined
      }
    }

    /**
     * Surface one side-question failure in its own session's composer.
     * @param {any} ctx - client plugin context.
     * @param {string} sessionId - the session that asked.
     * @param {string} text - notice body.
     */
    function notifyError(ctx, sessionId, text) {
      try {
        inputFor(ctx, sessionId)?.notify('error', text)
      } catch {
        // A session that navigated away has no notice target; the console
        // line the caller already wrote is the fallback.
      }
    }

    /**
     * Run one `/btw` invocation end to end.
     * @param {any} ctx - client plugin context.
     * @param {string} sessionId - session the question belongs to.
     * @param {string} question - the side question.
     * @returns {Promise<void>} resolves when the thread (or the failure) settled.
     */
    async function openBtw(ctx, sessionId, question) {
      const sidebar = ctx.get('betterSidebar')
      if (sidebar === undefined || typeof sidebar.openTab !== 'function') {
        console.warn('[btw] dsh-better-sidebar is not active; /btw needs its Side Chat page')
        notifyError(ctx, sessionId, '/btw needs the DSH-better-sidebar Side Chat page, but that plugin is not active.')
        return
      }

      // 1. Fork the conversation into an EMPTY Side Chat thread. An empty
      //    question is DSH-better-sidebar's "create now, prompt later" path;
      //    it keeps the first prompt (and the thread title) under our control.
      let childId
      try {
        const started = await sidebarCall('sidechat.start', { sessionId, question: '' })
        childId = started?.childId
      } catch (error) {
        console.error('[btw] could not create the side thread', error)
        notifyError(ctx, sessionId, `Could not create the btw side thread: ${error instanceof Error ? error.message : String(error)}`)
        return
      }
      if (typeof childId !== 'string' || childId === '') {
        console.error('[btw] side thread creation returned no thread id', childId)
        notifyError(ctx, sessionId, 'The btw side thread was created without an identity.')
        return
      }

      // 2. Mark BEFORE the first prompt: the Host's system-prompt section is
      //    evaluated when that first turn assembles its prompt.
      try {
        const marked = await ctx.connection.rpc.call(CHANNEL, 'mark', { childId, parentId: sessionId })
        if (marked === null || marked?.ok !== true) {
          console.warn('[btw] the side thread could not be marked as a btw session', marked)
        }
      } catch (error) {
        console.warn('[btw] the side thread could not be marked as a btw session', error)
      }

      // 3. Ask the question. The first prompt also earns the thread its
      //    durable `Side: <question>` label.
      try {
        await sidebarCall('sidechat.prompt', { childId, text: question.trim() })
      } catch (error) {
        console.error('[btw] could not send the side question', error)
        notifyError(ctx, sessionId, `The btw side thread was created, but the question could not be sent: ${error instanceof Error ? error.message : String(error)}`)
      }

      // 4. Bind that thread in the right sidebar. The `meta.threadId` is the
      //    same binding the Side Chat page's own thread menu writes, so the
      //    page follows the question even when a shared page was already open.
      try {
        sidebar.openTab({
          type: SIDE_CHAT_TAB,
          id: `${SIDE_CHAT_TAB}:${childId}`,
          title: labelOf(question),
          meta: { threadId: childId },
          reveal: true,
        }, scopeOf(ctx, sessionId))
      } catch (error) {
        console.error('[btw] could not open the Side Chat page', error)
      }
    }

    /**
     * One command-mode claim for `/btw <question>`.
     * @param {any} ctx - client plugin context.
     * @param {string} sessionId - owning session.
     * @returns {any} the CommandClaim.
     */
    function claimFor(ctx, sessionId) {
      return {
        name: 'btw',
        token: '/btw ',
        hint: HINT,
        async submit(args, _actx, attachments) {
          const question = String(args ?? '').trim()
          if (attachments.length > 0) {
            return { kind: 'error', text: '/btw does not accept attachments.' }
          }
          if (question === '') return { kind: 'error', text: USAGE }
          void openBtw(ctx, sessionId, question)
          return { kind: 'success' }
        },
      }
    }

    return {
      /** Wait for the command row, trigger pipeline, RPC carrier, and composer. */
      inject: ['commandUi', 'connection', 'inputTriggers', 'sessions', 'conversation'],
      /**
       * Register the `/btw` command row plus the invisible argument source.
       * @param {any} ctx - client plugin context.
       */
      apply(ctx) {
        ctx.effect(() => ctx.commandUi.register({
          name: 'btw',
          description: () => 'Ask a quick side question without interrupting the main conversation',
          icon: BtwIcon,
          available: () => true,
          ui: {
            kind: 'action',
            run(session) {
              const input = inputFor(ctx, String(session.sessionId))
              if (input === undefined) return
              // The action runs after the picked token is consumed; prime the
              // composer on the next task so the edit cannot race that consume.
              window.setTimeout(() => {
                try {
                  input.setDraft('/btw ')
                  input.focus()
                } catch (error) {
                  console.warn('[btw] could not prime the composer', error)
                }
              }, 0)
            },
          },
        }), 'btw: command row')

        ctx.effect(() => ctx.inputTriggers.registerSource({
          trigger: '/',
          name: 'btw',
          // After the built-in command and skill sources.
          order: 1,
          showGroupTitle: false,
          // The command row owns the menu entry; this source only adjudicates
          // Space/Enter over a line that already names /btw.
          candidates: async () => [],
          onPick: () => undefined,
          matchSpace(session, token) {
            return token === '/btw'
              ? { claim: claimFor(ctx, String(session.sessionId)) }
              : undefined
          },
          async matchClaim(session, token) {
            return token === '/btw'
              ? claimFor(ctx, String(session.sessionId))
              : undefined
          },
          async matchEnter(session, line, signal, envelope) {
            if (!/^\/btw(?=$|[\t\n\r ])/u.test(line)) return undefined
            const question = line.slice('/btw'.length).trim()
            if (envelope.attachments > 0) throw new Error('/btw does not accept attachments.')
            if (question === '') throw new Error(USAGE)
            // 'handled' ends the adjudication without committing the draft, so
            // the source consumes the whole line itself.
            const sessionId = String(session.sessionId)
            try {
              inputFor(ctx, sessionId)?.setDraft('')
            } catch (error) {
              console.warn('[btw] could not clear the consumed command line', error)
            }
            void openBtw(ctx, sessionId, question)
            return 'handled'
          },
        }), 'btw: slash adjudication')
      },
    }
  },
})
