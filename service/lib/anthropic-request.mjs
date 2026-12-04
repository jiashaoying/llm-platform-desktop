function systemText(system) {
  if (typeof system === 'string') return system
  if (Array.isArray(system)) {
    return system
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n\n')
  }
  return ''
}

function normalizeBlocks(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  if (Array.isArray(content)) return content.filter((block) => block && typeof block === 'object')
  return []
}

function toolResultText(content, isError) {
  let text = ''
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    text = content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join('\n')
    const others = content.filter((block) => block && block.type !== 'text')
    if (others.length) text += others.map((block) => `[${block.type}]`).join(' ')
  }
  if (isError) text = `[tool error] ${text}`
  return text || ''
}

function imageUrl(source) {
  if (!source || typeof source !== 'object') return ''
  if (source.type === 'base64' && source.data) {
    return `data:${source.media_type || 'image/png'};base64,${source.data}`
  }
  if (typeof source.url === 'string') return source.url
  return ''
}

function mapToolChoice(choice) {
  if (!choice || typeof choice !== 'object') return undefined
  switch (choice.type) {
    case 'auto':
      return 'auto'
    case 'any':
      return 'required'
    case 'none':
      return 'none'
    case 'tool':
      return choice.name ? { type: 'function', function: { name: choice.name } } : 'auto'
    default:
      return undefined
  }
}

export function anthropicToOpenAI(body, { defaultModel = '', modelIds = null } = {}) {
  const requestedModel = typeof body?.model === 'string' ? body.model : ''
  const model = requestedModel && modelIds?.includes(requestedModel)
    ? requestedModel
    : (defaultModel || requestedModel)

  const messages = []
  const system = systemText(body?.system)
  if (system) messages.push({ role: 'system', content: system })

  const inputMessages = Array.isArray(body?.messages) ? body.messages : []
  for (const message of inputMessages) {
    const role = message?.role === 'assistant' ? 'assistant' : 'user'
    const blocks = normalizeBlocks(message?.content)

    if (role === 'assistant') {
      const texts = []
      const toolCalls = []
      for (const block of blocks) {
        if (block.type === 'text' && typeof block.text === 'string') {
          texts.push(block.text)
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id || 'call_' + Math.random().toString(36).slice(2, 10),
            type: 'function',
            function: {
              name: block.name || 'tool',
              arguments: JSON.stringify(block.input ?? {}),
            },
          })
        }
        // thinking / image 等历史块无法映射，忽略
      }
      const text = texts.join('\n')
      const out = { role: 'assistant', content: text || (toolCalls.length ? null : '') }
      if (toolCalls.length) out.tool_calls = toolCalls
      messages.push(out)
      continue
    }

    const toolMessages = []
    const parts = []
    for (const block of blocks) {
      if (block.type === 'tool_result') {
        toolMessages.push({
          role: 'tool',
          tool_call_id: block.tool_use_id || '',
          content: toolResultText(block.content, block.is_error),
        })
      } else if (block.type === 'text') {
        parts.push({ type: 'text', text: typeof block.text === 'string' ? block.text : '' })
      } else if (block.type === 'image') {
        const url = imageUrl(block.source)
        if (url) parts.push({ type: 'image_url', image_url: { url } })
      }
    }
    messages.push(...toolMessages)
    if (parts.length) {
      if (parts.every((part) => part.type === 'text')) {
        messages.push({ role: 'user', content: parts.map((part) => part.text).join('\n') })
      } else {
        messages.push({ role: 'user', content: parts })
      }
    }
  }

  const out = { model, messages, stream: Boolean(body?.stream) }
  if (typeof body?.max_tokens === 'number') out.max_tokens = body.max_tokens
  if (typeof body?.temperature === 'number') out.temperature = body.temperature
  if (typeof body?.top_p === 'number') out.top_p = body.top_p
  if (Array.isArray(body?.stop_sequences) && body.stop_sequences.length) {
    out.stop = body.stop_sequences
  }
  if (Array.isArray(body?.tools) && body.tools.length) {
    out.tools = body.tools
      .filter((tool) => tool && tool.name)
      .map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description || '',
          parameters: tool.input_schema || { type: 'object', properties: {} },
        },
      }))
  }
  const toolChoice = mapToolChoice(body?.tool_choice)
  if (toolChoice !== undefined) out.tool_choice = toolChoice

  return { openaiBody: out, requestedModel, model }
}

export function estimateTokens(body) {
  const relevant = {
    system: body?.system ?? '',
    messages: body?.messages ?? [],
    tools: body?.tools ?? [],
  }
  const chars = JSON.stringify(relevant).length
  return Math.max(1, Math.ceil(chars / 2))
}
