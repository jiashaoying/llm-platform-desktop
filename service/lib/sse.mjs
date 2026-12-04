export function createSSEParser(onEvent) {
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let current = { event: '', data: [], id: '' }

  function dispatch() {
    if (current.data.length > 0) {
      onEvent({ event: current.event || 'message', data: current.data.join('\n'), id: current.id })
    }
    current = { event: '', data: [], id: '' }
  }

  function processLine(line) {
    if (line === '') {
      dispatch()
      return
    }
    if (line.startsWith(':')) return
    const i = line.indexOf(':')
    const field = i === -1 ? line : line.slice(0, i)
    let value = i === -1 ? '' : line.slice(i + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') current.data.push(value)
    else if (field === 'event') current.event = value
    else if (field === 'id') current.id = value
  }

  function feed(chunk) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
    let nl
    while ((nl = buffer.indexOf('\n')) >= 0) {
      let line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      processLine(line)
    }
  }

  function end() {
    buffer += decoder.decode()
    if (buffer) {
      processLine(buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer)
      buffer = ''
    }
    processLine('')
  }

  return { feed, end }
}

export function formatSSE(event, dataObj) {
  return `event: ${event}\ndata: ${JSON.stringify(dataObj)}\n\n`
}

export function formatSSEData(dataObj) {
  return `data: ${JSON.stringify(dataObj)}\n\n`
}
