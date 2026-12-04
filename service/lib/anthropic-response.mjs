import { createHmac, randomBytes } from 'node:crypto'

const SIGNATURE_SALT = randomBytes(32)

export function synthSignature(text) {
  return createHmac('sha256', SIGNATURE_SALT).update(String(text)).digest('base64url')
}

export function mapStopReason(finishReason, hasToolCalls) {
  if (hasToolCalls) return 'tool_use'
  switch (finishReason) {
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    default:
      return 'end_turn'
  }
}

export function openAIToAnthropic(json, { model, thinkingExpose = true } = {}) {
  const choice = json?.choices?.[0] || {}
  const message = choice.message || {}
  const content = []

  if (thinkingExpose && typeof message.reasoning_content === 'string' && message.reasoning_content) {
    content.push({
      type: 'thinking',
      thinking: message.reasoning_content,
      signature: synthSignature(message.reasoning_content),
    })
  }
  if (typeof message.content === 'string' && message.content.length > 0) {
    content.push({ type: 'text', text: message.content })
  }
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  for (const toolCall of toolCalls) {
    let input = {}
    try {
      input = JSON.parse(toolCall.function?.arguments || '{}')
    } catch {
      input = { _unparsed: toolCall.function?.arguments || '' }
    }
    content.push({
      type: 'tool_use',
      id: toolCall.id || 'toolu_' + randomBytes(9).toString('base64url'),
      name: toolCall.function?.name || 'tool',
      input,
    })
  }
  if (content.length === 0) content.push({ type: 'text', text: '' })

  const usage = json?.usage || {}
  return {
    id: 'msg_' + randomBytes(12).toString('base64url'),
    type: 'message',
    role: 'assistant',
    model: model || json?.model || 'unknown',
    content,
    stop_reason: mapStopReason(choice.finish_reason, toolCalls.length > 0),
    stop_sequence: null,
    usage: {
      input_tokens: usage.prompt_tokens ?? 0,
      output_tokens: usage.completion_tokens ?? 0,
    },
  }
}
