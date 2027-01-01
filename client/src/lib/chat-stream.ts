/**
 * Read a streamed chat answer. `onText` gets the whole answer so far each time
 * more arrives. If the answer breaks off, what was written is kept and the
 * reason is added below it.
 */
export async function readChatStream(res: Response, onText: (textSoFar: string) => void): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) throw new Error('No response body')
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let problem = ''

  const readLine = (line: string) => {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    let chunk: { choices?: { delta?: { content?: string | null } }[]; error?: { message?: string } }
    try { chunk = JSON.parse(data) } catch { return }
    if (chunk.error) problem = chunk.error.message ?? 'The answer was interrupted.'
    const piece = chunk.choices?.[0]?.delta?.content
    if (piece) {
      text += piece
      onText(text)
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.forEach(readLine)
    }
    readLine(buffer)
  } catch (err) {
    problem = err instanceof Error ? err.message : 'The connection was lost.'
  }

  if (!problem) return text
  return text ? `${text}\n\n*Error: ${problem}*` : `Error: ${problem}`
}
