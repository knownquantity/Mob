// Minimal OpenAI-compatible chat client for the experiment swarms.
// Mob itself never calls a model: bring your own agents. Only the experiment
// harnesses in this folder use this file to run their swarms.
// Env: MOB_MODEL_BASE_URL, MOB_MODEL_API_KEY, MOB_MODEL_NAME, or MOB_API_KEY as
// a shorthand for an OpenCode Go key with Swarm A's model.
export function providerConfig(env = process.env) {
  const goKey = env.MOB_API_KEY ?? ''
  return {
    baseUrl: env.MOB_MODEL_BASE_URL ?? (goKey ? 'https://opencode.ai/inference/go/openai/v1' : ''),
    apiKey: env.MOB_MODEL_API_KEY ?? goKey,
    model: env.MOB_MODEL_NAME ?? (goKey ? 'deepseek-v4.1-flash' : ''),
    session: env.MOB_MODEL_SESSION ?? `mob-${process.pid}-${Math.random().toString(36).slice(2, 10)}`,
    maxTokens: Number(env.MOB_MODEL_MAX_TOKENS ?? 1200)
  }
}

const BACKOFF_SCALE = Number(process.env.MOB_BACKOFF_MS ?? 1000)
function backoff(attempt, retryAfter, onWait) {
  const header = Number(retryAfter)
  const wait = Math.min(Number.isFinite(header) && header > 0 ? header * 1000 : Math.min(20000, BACKOFF_SCALE * 2 ** attempt) * (0.5 + Math.random() / 2), 30000)
  // Callers that keep a clock (MobBench) do not count waiting out provider errors.
  onWait?.(wait)
  return new Promise((resolve) => setTimeout(resolve, wait))
}

export function makeLiveProvider(config) {
  if (!config.baseUrl || !config.model) throw new Error('set MOB_MODEL_BASE_URL, MOB_MODEL_API_KEY and MOB_MODEL_NAME (or MOB_API_KEY)')
  const base = config.baseUrl.replace(/\/$/, '')
  const session = config.session ?? `mob-${process.pid}`
  // Rate limits (429), server errors (5xx) and network failures are retried
  // with exponential backoff and jitter, honouring Retry-After. Other 4xx
  // errors are the request's fault and fail at once.
  const chat = async (messages, options = {}) => {
    let lastError = null
    const attempts = options.retries ?? config.retries ?? 7
    for (let attempt = 0; attempt < attempts; attempt++) {
      let response
      try {
        response = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}`, 'x-opencode-session': session },
          body: JSON.stringify({
            model: options.model ?? config.model,
            temperature: options.temperature ?? 0.2,
            max_tokens: options.maxTokens ?? config.maxTokens ?? 1200,
            ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {}),
            messages
          })
        })
      } catch (error) {
        lastError = Object.assign(new Error(`provider network error: ${error.message}`), { provider: true })
        await backoff(attempt, null, options.onWait)
        continue
      }
      const text = await response.text()
      if (response.ok) {
        const json = JSON.parse(text)
        return { text: json.choices?.[0]?.message?.content ?? '', usage: json.usage ?? null, model: json.model ?? config.model, raw: json, retries: attempt }
      }
      lastError = Object.assign(new Error(`provider HTTP ${response.status}: ${text.slice(0, 300)}`), { provider: true, status: response.status })
      if (response.status !== 429 && response.status < 500) throw lastError
      await backoff(attempt, response.headers.get('retry-after'), options.onWait)
    }
    throw lastError
  }
  return { mode: 'live', model: config.model, session, chat }
}
