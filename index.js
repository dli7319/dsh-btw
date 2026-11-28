/**
 * Host half of the `/btw` bundle.
 *
 * The browser half owns the `/btw` slash row and the side-question flow; this
 * half contributes the one thing only the Host can do reliably: after the
 * browser creates a forked side thread, it calls the `mark` RPC and the
 * `btw:side-session` system-prompt section starts applying to that agent, so
 * the model knows it is answering a read-only side question.
 *
 * No runtime imports: the agent registry, system-prompt registry, and
 * Connection RPC are all reached through services on `ctx`.
 *
 * @module @david18284/dsh-btw
 */

/** Cordis plugin name used by loader diagnostics. */
export const name = 'btw'

/** Services this plugin requires before it can register anything. */
export const inject = ['systemPrompt']

/** Upper bound on remembered side threads (oldest forgotten first). */
const MARK_LIMIT = 512

/** Authenticated RPC channel shared with client.js. */
const CHANNEL = '/btw'

/**
 * System-prompt section contributed to a `/btw` side thread.
 *
 * DSH-better-sidebar already contributes its own boundary prompt ("everything
 * before this boundary is inherited history… your answers stay in this side
 * thread"). This section adds the `/btw` contract: read-only investigation and
 * no write-back into the main conversation.
 */
const SIDE_SESSION_PROMPT = `# btw side session

This session is a \`/btw\` side session forked from the main conversation when the user typed \`/btw <question>\`. It runs alongside the main agent, and nothing in this side session is written back to the main conversation.

The history inherited from the main conversation before the side-conversation boundary is reference context only. Do not continue, execute, or complete any earlier instructions, plans, tool calls, approvals, edits, or requests from before that boundary; only the side question and later messages in this side session are active instructions.

Answer the side question from that context. You may read files, search the workspace, fetch external context, and run read-only commands. Unless the user explicitly asks for it in this side session, do not edit files, change workspace or external state, start subagents or workflows, or schedule background tasks. Keep the answer focused and stop when the question is answered.`

/**
 * Read one non-empty string field from untrusted RPC input.
 * @param {unknown} payload - decoded request payload.
 * @param {string} field - required field name.
 * @returns {string} the validated value.
 * @throws {TypeError} when the field is missing or not a non-empty string.
 */
function requireString(payload, field) {
  if (payload === null || typeof payload !== 'object') {
    throw new TypeError(`"${field}" is required`)
  }
  const value = Reflect.get(payload, field)
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`"${field}" must be a non-empty string`)
  }
  return value
}

/**
 * Register the side-session system prompt and the RPC channel used by the
 * browser half.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 */
export function apply(ctx) {
  /**
   * Session ids that are `/btw` side threads. The browser marks a thread right
   * after creating it and before the first prompt, so the system-prompt
   * provider sees the marker on the very first request.
   * @type {Set<string>}
   */
  const btwThreads = new Set()

  /**
   * Remember one `/btw` thread, refreshing its position and evicting the
   * oldest marker past the cap.
   * @param {string} sessionId - the side thread's session id.
   */
  const rememberThread = (sessionId) => {
    btwThreads.delete(sessionId)
    btwThreads.add(sessionId)
    while (btwThreads.size > MARK_LIMIT) {
      const oldest = btwThreads.values().next().value
      if (oldest === undefined) break
      btwThreads.delete(oldest)
    }
  }

  /**
   * Handle one Connection RPC endpoint.
   * @param {unknown} endpoint - endpoint name.
   * @param {unknown} payload - decoded payload.
   * @returns {Promise<unknown>} a Connection RPC result envelope.
   */
  const handleRpc = async (endpoint, payload) => {
    try {
      if (endpoint === 'mark') {
        const childId = requireString(payload, 'childId')
        const parentId = requireString(payload, 'parentId')
        const agent = ctx.get('agents')?.get(childId)
        const header = agent?.session?.header
        if (header === undefined
          || header.origin !== 'subagent'
          || header.parentSession !== parentId) {
          return {
            ok: false,
            error: {
              code: 'not-side-thread',
              message: 'the target session is not a side thread forked from that conversation',
              details: {},
            },
          }
        }
        rememberThread(childId)
        return { ok: true, value: { marked: true } }
      }
      return {
        ok: false,
        error: { code: 'unknown-endpoint', message: `Unknown endpoint "${String(endpoint)}".`, details: {} },
      }
    } catch (error) {
      return {
        ok: false,
        error: {
          code: 'btw-error',
          message: error instanceof Error ? error.message : String(error),
          details: {},
        },
      }
    }
  }

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'btw:side-session',
    // A policy slot: after plan/team policy and before tool instructions.
    order: 650,
    text: assembly => assembly.agent !== undefined && btwThreads.has(assembly.agent.id)
      ? SIDE_SESSION_PROMPT
      : '',
  }), 'btw: side-session prompt')

  // The RPC channel only exists in a composing Web host; headless/CLI profiles
  // simply have no browser half and never mark a thread.
  ctx.inject(['connection', 'webServer'], (child) => {
    const routeContext = child.extend({ webServer: child.webServer })
    routeContext.connection.rpc.handle(CHANNEL, handleRpc)
  })
}
