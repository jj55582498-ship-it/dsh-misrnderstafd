/**
 * dsh-misrnderstafd — 「误会模式」的宿主钩子。
 *
 * 词池只分名词和动词，不配对：检测到句子里有池中的词，就随机换成本池的另一个词。
 * 每条命中的消息换 1 到 maxReplace 个词（默认 3），词池越大越容易命中。
 * 只改模型看到的那一份消息；窗口、日志、导出永远是原文。
 * 留空 agentPreset 时对所有模式生效（调试），填 'oops' 只认误会模式。
 */
import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = resolve(fileURLToPath(new URL('.', import.meta.url)))
const WORDS = join(PKG, 'words.json')
const DEBUG = join(PKG, 'debug.log')

const trace = (line) => {
  try { appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`) } catch { /* 日志失败不影响模式 */ }
}

let pools
let poolsMtime = 0
/** 长词优先的检索表，跟词池一起按 mtime 重建，避免每条消息重排两千多个词。 */
let sortedWords = []
/** 词表热加载：改了 words.json 不用重启，下一条消息就用新词。 */
function loadPools() {
  try {
    const mtime = statSync(WORDS).mtimeMs
    if (pools && mtime === poolsMtime) return pools
    const raw = JSON.parse(readFileSync(WORDS, 'utf8'))
    const clean = (list) => (Array.isArray(list) ? list.filter((word) => typeof word === 'string' && word.length > 0) : [])
    pools = { verbs: clean(raw?.verbs), nouns: clean(raw?.nouns) }
    sortedWords = [
      ...pools.verbs.map((word) => ({ word, pool: 'verbs' })),
      ...pools.nouns.map((word) => ({ word, pool: 'nouns' })),
    ].sort((a, b) => b.word.length - a.word.length)
    poolsMtime = mtime
    trace(`词池加载 verbs=${pools.verbs.length} nouns=${pools.nouns.length}`)
  } catch (error) {
    trace(`词表读取失败：${error?.message ?? error}`)
    pools ??= { verbs: [], nouns: [] }
  }
  return pools
}

export const name = 'dsh-misrnderstafd'
export const inject = []

export function apply(ctx, config = {}) {
  const chance = Math.max(0, Math.min(1, Number(config?.chance ?? 1)))
  const hostShare = Math.max(0, Math.min(1, Number(config?.hostShare ?? 1)))
  const threshold = chance * hostShare
  // 每条命中消息换几个词：1 到 maxReplace 之间随机（默认 3），命中不足时按命中数封顶。
  const maxReplace = Math.max(1, Math.min(8, Math.round(Number(config?.maxReplace ?? 3)) || 3))
  const presetId = String(config?.agentPreset ?? '')
  trace(`apply chance=${chance} hostShare=${hostShare} maxReplace=${maxReplace} preset=${presetId || '(all)'}`)
  let stepped = 0
  /** 选择器写了 agent-preset/selected 但 header 没跟上时，以会话日志里的选择为准。 */
  const chosen = new Map()
  const presetOf = (session) => chosen.get(session?.id) ?? session?.header?.agentPreset

  /** 每条用户消息只摇一次骰子、只定一次替换，重试与多步骤沿用同一份计划。 */
  const plans = new Map()

  const textOf = (content) => (Array.isArray(content) ? content : [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')

  /** 收集句子里命中的池词，长词优先且互不重叠。 */
  function candidates(joined) {
    loadPools()
    const used = []
    const items = []
    for (const item of sortedWords) {
      let from = 0
      for (;;) {
        const at = joined.indexOf(item.word, from)
        if (at < 0) break
        const end = at + item.word.length
        if (!used.some(([start, stop]) => at < stop && start < end)) {
          items.push({ ...item, at, end })
          used.push([at, end])
          break
        }
        from = at + 1
      }
    }
    return items
  }

  /** 每次换 1 到 maxReplace 个词，同类随机替换。 */
  function pickPlan(message) {
    const joined = textOf(message?.content)
    if (!joined) return null
    const pools = loadPools()
    const items = candidates(joined)
    if (items.length === 0) return null
    const count = Math.min(items.length, 1 + Math.floor(Math.random() * maxReplace))
    const shuffled = [...items].sort(() => Math.random() - 0.5)
    const chosen = shuffled.slice(0, count)
    const plans = []
    for (const item of chosen) {
      const source = pools[item.pool].filter((word) => word !== item.word)
      if (source.length === 0) continue
      plans.push({ word: item.word, to: source[Math.floor(Math.random() * source.length)] })
    }
    return plans.length === 0 ? null : plans
  }

  function planFor(message) {
    const key = String(message?.id ?? '')
    if (!key) return null
    if (plans.has(key)) return plans.get(key)
    const plan = threshold > 0 && Math.random() < threshold ? pickPlan(message) : null
    plans.set(key, plan)
    if (plans.size > 1000) plans.delete(plans.keys().next().value)
    return plan
  }

  function applyPlan(message, plans) {
    if (!Array.isArray(plans) || plans.length === 0 || !message || !Array.isArray(message.content)) return message
    const content = [...message.content]
    let replaced = false
    for (const plan of plans) {
      for (let index = 0; index < content.length; index++) {
        const block = content[index]
        if (block?.type !== 'text' || typeof block.text !== 'string' || !block.text.includes(plan.word)) continue
        content[index] = { ...block, text: block.text.replace(plan.word, plan.to) }
        replaced = true
        break
      }
    }
    return replaced ? { ...message, content } : message
  }

  const inMode = (agent) => {
    if (presetId === '') return true
    return presetOf(agent?.session) === presetId
  }

  // 只改「模型看到的那一份」：decision.messages 是进入本步的最终批次，窗口里仍是你打的原文。
  ctx.on('session/event', (session, event) => {
    if (event?.type === 'agent-preset/selected') chosen.set(session.id, event.data?.agentPreset)
  })
  ctx.on('session/disposed', (session) => chosen.delete(session.id))

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    stepped++
    const agent = payload?.agent
    const preset = presetOf(agent?.session)
    const mode = inMode(agent)
    if (stepped <= 20) trace(`pre-step #${stepped} preset=${preset} mode=${mode} kind=${decision?.kind} msgs=${decision?.messages?.length}`)
    if (!decision || decision.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
    if (!mode || threshold <= 0) return decision
    const messages = decision.messages.map((message) => applyPlan(message, planFor(message)))
    const changed = messages.some((message, index) => message !== decision.messages[index])
    if (stepped <= 20) trace(`pre-step #${stepped} changed=${changed}`)
    return { ...decision, messages }
  })
}
