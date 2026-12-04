import { randomBytes } from 'node:crypto'
import { mapStopReason, synthSignature } from './anthropic-response.mjs'

export function createAnthropicStreamTranslator({
  model,
  messageId,
  thinkingExpose = true,
  sign = synthSignature,
  emit = () => {},
} = {}) {
  const id = messageId || 'msg_' + randomBytes(12).toString('base64url')
  let started = false
  let finished = false
  let nextIndex = 0
  let thinkingIndex = -1
  let textIndex = -1
  let thinkingOpen = false
  let textOpen = false
  let thinkingText = ''
  let stopReason = null
  let usage = { input_tokens: 0, output_tokens: 0 }
  const toolBlocks = new Map()

  function start() {
    if (started) return
    started = true
    emit('message_start', {
      type: 'message_start',
      message: {
        id,
        type: 'message',
        role: 'assistant',
        model: model || 'unknown',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      },
    })
    emit('ping', { type: 'ping' })
  }

  function openThinking() {
    start()
    thinkingIndex = nextIndex++
    thinkingOpen = true
    emit('content_block_start', {
      type: 'content_block_start',
      index: thinkingIndex,
      content_block: { type: 'thinking', thinking: '' },
    })
  }

  function closeThinking() {
    if (!thinkingOpen) return
    thinkingOpen = false
    emit('content_block_delta', {
      type: 'content_block_delta',
      index: thinkingIndex,
      delta: { type: 'signature_delta', signature: sign(thinkingText) },
    })
    emit('content_block_stop', { type: 'content_block_stop', index: thinkingIndex })
  }

  function openText() {
    textIndex = nextIndex++
    textOpen = true
    emit('content_block_start', {
      type: 'content_block_start',
      index: textIndex,
      content_block: { type: 'text', text: '' },
    })
  }

  function closeText() {
    if (!textOpen) return
    textOpen = false
    emit('content_block_stop', { type: 'content_block_stop', index: textIndex })
  }

  function ensureToolBlock(openaiIndex, toolCall) {
    let block = toolBlocks.get(openaiIndex)
    if (!block) {
      block = {
        index: null,
        id: toolCall.id || 'toolu_' + randomBytes(9).toString('base64url'),
        name: toolCall.function?.name || '',
        started: false,
        pending: '',
      }
      toolBlocks.set(openaiIndex, block)
    } else if (toolCall.id) {
      block.id = toolCall.id
    }
    if (toolCall.function?.name && !block.name) block.name = toolCall.function.name
    return block
  }

  function flushPending(block) {
    if (!block.started || !block.pending) return
    emit('content_block_delta', {
      type: 'content_block_delta',
      index: block.index,
      delta: { type: 'input_json_delta', partial_json: block.pending },
    })
    block.pending = ''
  }

  function startToolBlock(block) {
    if (block.started || !block.name) return
    block.index = nextIndex++
    block.started = true
    emit('content_block_start', {
      type: 'content_block_start',
      index: block.index,
      content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
    })
    flushPending(block)
  }

  function feed(chunk) {
    if (finished) return
    const choice = chunk?.choices?.[0]
    const delta = choice?.delta || {}
    if (chunk?.usage) {
      usage = {
        input_tokens: chunk.usage.prompt_tokens ?? usage.input_tokens,
        output_tokens: chunk.usage.completion_tokens ?? usage.output_tokens,
      }
    }
    if (!started) start()

    if (thinkingExpose && typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
      if (!thinkingOpen && !textOpen && toolBlocks.size === 0) openThinking()
      if (thinkingOpen) {
        thinkingText += delta.reasoning_content
        emit('content_block_delta', {
          type: 'content_block_delta',
          index: thinkingIndex,
          delta: { type: 'thinking_delta', thinking: delta.reasoning_content },
        })
      }
    }

    if (typeof delta.content === 'string' && delta.content) {
      closeThinking()
      if (!textOpen) openText()
      emit('content_block_delta', {
        type: 'content_block_delta',
        index: textIndex,
        delta: { type: 'text_delta', text: delta.content },
      })
    }

    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length) {
      closeThinking()
      closeText()
      for (const toolCall of delta.tool_calls) {
        const openaiIndex = toolCall.index ?? 0
        const block = ensureToolBlock(openaiIndex, toolCall)
        const args = toolCall.function?.arguments
        if (typeof args === 'string' && args) {
          if (!block.started) block.pending += args
          else {
            emit('content_block_delta', {
              type: 'content_block_delta',
              index: block.index,
              delta: { type: 'input_json_delta', partial_json: args },
            })
          }
        }
        startToolBlock(block)
      }
    }

    if (choice?.finish_reason) stopReason = choice.finish_reason
  }

  function finish() {
    if (finished) return
    finished = true
    start()
    closeThinking()
    closeText()
    for (const block of toolBlocks.values()) {
      if (!block.started) {
        if (!block.name) block.name = 'tool'
        startToolBlock(block)
      }
      flushPending(block)
      emit('content_block_stop', { type: 'content_block_stop', index: block.index })
    }
    emit('message_delta', {
      type: 'message_delta',
      delta: {
        stop_reason: mapStopReason(stopReason, toolBlocks.size > 0),
        stop_sequence: null,
      },
      usage: { output_tokens: usage.output_tokens },
    })
    emit('message_stop', { type: 'message_stop' })
  }

  function fail(message) {
    if (finished) return
    finished = true
    start()
    emit('error', { type: 'error', error: { type: 'api_error', message } })
  }

  return {
    feed,
    finish,
    fail,
    get usage() {
      return { ...usage }
    },
  }
}
