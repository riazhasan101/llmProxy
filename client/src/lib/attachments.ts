// Turns files picked in the chat into something a model can read. Everything
// happens in the browser: images are shrunk, and documents become plain text, so
// the server only ever sees an ordinary chat request.

export type Attachment =
  | { kind: 'image'; name: string; dataUrl: string }
  | { kind: 'text'; name: string; text: string }

export const MAX_ATTACHMENTS = 5
export const ACCEPTED_FILES =
  'image/*,.pdf,.docx,.xlsx,.txt,.md,.csv,.tsv,.json,.xml,.html,.css,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.cs,.go,.rs,.php,.rb,.sql,.sh,.yml,.yaml,.ini,.log,.srt'

const MAX_FILE_BYTES = 20 * 1024 * 1024
// Enough for a long document while leaving room in a free model's context.
const MAX_TEXT_CHARS = 60_000
const MAX_IMAGE_SIDE = 1568
const MAX_PDF_PAGES = 60
const MAX_SCANNED_PAGES = 4
const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024

export class AttachmentError extends Error {}

function clip(text: string): string {
  const clean = text.split('\0').join('').trim()
  return clean.length > MAX_TEXT_CHARS
    ? `${clean.slice(0, MAX_TEXT_CHARS)}\n\n[The file is longer; only the first part is included.]`
    : clean
}

function toJpeg(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff' // transparent areas would turn black in a JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

async function readImage(file: File): Promise<Attachment> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return { kind: 'image', name: file.name, dataUrl: toJpeg(img, img.naturalWidth, img.naturalHeight) }
  } catch {
    throw new AttachmentError(`${file.name}: this image format can't be opened here. Try JPG or PNG.`)
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Old Bangla PDFs (Bijoy / SutonnyMJ fonts) extract as Latin symbols, not Bangla.
export function looksLikeLegacyBangla(text: string): boolean {
  if (/[\u0980-\u09FF]/.test(text)) return false
  const odd = text.match(/[\u00A1-\u00BF\u2020\u2021\u02C6\u2030\u2039\u203A\u0160\u0152]/g)?.length ?? 0
  return text.length > 50 && odd / text.length > 0.03
}

async function readPdf(file: File): Promise<Attachment[]> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: await file.arrayBuffer() })
  try {
    const doc = await task.promise
    const pages: string[] = []
    let length = 0
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PDF_PAGES) && length < MAX_TEXT_CHARS; n++) {
      const content = await (await doc.getPage(n)).getTextContent()
      const text = content.items.map(i => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('')
      pages.push(text)
      length += text.length
    }
    const text = pages.join('\n\n').trim()
    if (text.length >= pages.length * 30 && !looksLikeLegacyBangla(text)) {
      const cut = doc.numPages > pages.length ? `\n\n[Only the first ${pages.length} of ${doc.numPages} pages are included.]` : ''
      return [{ kind: 'text', name: file.name, text: clip(text) + cut }]
    }

    // Scanned or legacy-font PDF: let the model look at the pages instead.
    const shots: Attachment[] = []
    for (let n = 1; n <= Math.min(doc.numPages, MAX_SCANNED_PAGES); n++) {
      const page = await doc.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: MAX_IMAGE_SIDE / Math.max(base.width, base.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      await page.render({ canvas, viewport }).promise
      shots.push({
        kind: 'image',
        name: `${file.name} (page ${n} of ${doc.numPages})`,
        dataUrl: toJpeg(canvas, canvas.width, canvas.height),
      })
    }
    return shots
  } catch (err) {
    if ((err as Error)?.name === 'PasswordException') {
      throw new AttachmentError(`${file.name}: this PDF has a password. Remove it and try again.`)
    }
    throw new AttachmentError(`${file.name}: this PDF couldn't be read.`)
  } finally {
    void task.destroy()
  }
}

async function unzip(file: File, wanted: (path: string) => boolean): Promise<Record<string, string>> {
  const { unzipSync, strFromU8 } = await import('fflate')
  let total = 0
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: f => wanted(f.name) && (total += f.originalSize) <= MAX_UNZIPPED_BYTES,
  })
  return Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, strFromU8(data)]))
}

const parseXml = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml')
const tags = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name))

export function docxText(documentXml: string): string {
  return tags(parseXml(documentXml), 'p').map(p =>
    Array.from(p.getElementsByTagNameNS('*', '*')).map(el =>
      el.localName === 't' ? el.textContent
        : el.localName === 'tab' && el.parentElement?.localName === 'r' ? '\t'
          : el.localName === 'br' ? '\n' : '').join('')).join('\n')
}

const columnIndex = (ref: string) =>
  [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

export function xlsxText(files: Record<string, string>): string {
  const text = (el: Element) => tags(el, 't').map(t => t.textContent).join('')
  const shared = files['xl/sharedStrings.xml'] ? tags(parseXml(files['xl/sharedStrings.xml']), 'si').map(text) : []
  const names = files['xl/workbook.xml'] ? tags(parseXml(files['xl/workbook.xml']), 'sheet').map(s => s.getAttribute('name')) : []
  const sheets = Object.keys(files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))
    .sort((a, b) => parseInt(a.replace(/\D+/g, ''), 10) - parseInt(b.replace(/\D+/g, ''), 10))
  return sheets.map((path, i) => {
    const rows = tags(parseXml(files[path]), 'row').map(row => {
      const cells: string[] = []
      for (const c of tags(row, 'c')) {
        const value = tags(c, 'v')[0]?.textContent ?? ''
        const type = c.getAttribute('t')
        const col = c.getAttribute('r') ? columnIndex(c.getAttribute('r')!) : cells.length
        cells[col] = type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? text(c) : value
      }
      return Array.from(cells, v => v ?? '').join('\t')
    })
    return `# ${names[i] ?? `Sheet ${i + 1}`}\n${rows.join('\n')}`
  }).join('\n\n')
}

async function readOffice(file: File, ext: string): Promise<Attachment> {
  let text = ''
  try {
    if (ext === 'docx') {
      text = docxText((await unzip(file, p => p === 'word/document.xml'))['word/document.xml'])
    } else {
      text = xlsxText(await unzip(file, p => /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/.test(p)))
    }
  } catch {
    throw new AttachmentError(`${file.name}: this file couldn't be read.`)
  }
  if (!text.trim()) throw new AttachmentError(`${file.name}: no text was found in this file.`)
  return { kind: 'text', name: file.name, text: clip(text) }
}

export async function readAttachment(file: File): Promise<Attachment[]> {
  if (file.size > MAX_FILE_BYTES) throw new AttachmentError(`${file.name}: files can be up to 20 MB.`)
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  if (file.type.startsWith('image/')) return [await readImage(file)]
  if (ext === 'pdf' || file.type === 'application/pdf') return readPdf(file)
  if (ext === 'docx' || ext === 'xlsx') return [await readOffice(file, ext)]
  if (ext === 'doc' || ext === 'xls') {
    throw new AttachmentError(`${file.name}: old Office files aren't supported. Save it as .${ext}x and try again.`)
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
  if (!utf16 && bytes.subarray(0, 4096).includes(0)) {
    throw new AttachmentError(`${file.name}: this file type isn't supported. Use an image, PDF, Word, Excel or text file.`)
  }
  const text = new TextDecoder(utf16 ? (bytes[0] === 0xff ? 'utf-16le' : 'utf-16be') : 'utf-8').decode(bytes)
  if (!text.trim()) throw new AttachmentError(`${file.name}: this file is empty.`)
  return [{ kind: 'text', name: file.name, text: clip(text) }]
}

type ContentBlock = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
interface SendableMessage { role: 'user' | 'assistant'; content: string; attachments?: Attachment[] }

// Every request resends the conversation. Only the newest images go along, which
// keeps the request under the server's 10 MB limit.
const MAX_IMAGES_PER_REQUEST = 6

export function toApiMessages(messages: SendableMessage[]): { role: string; content: string | ContentBlock[] }[] {
  let imagesLeft = MAX_IMAGES_PER_REQUEST
  return [...messages].reverse().map(m => {
    const parts: string[] = []
    const images: ContentBlock[] = []
    for (const a of m.attachments ?? []) {
      if (a.kind === 'text') parts.push(`[Attached file: ${a.name}]\n${a.text}\n[End of file]`)
      else if (a.dataUrl && imagesLeft > 0) {
        imagesLeft--
        images.push({ type: 'image_url', image_url: { url: a.dataUrl } })
      } else parts.push(`[An image was attached earlier: ${a.name}]`)
    }
    parts.push(m.content || 'Look at the attachment and tell me what it contains.')
    const text = parts.join('\n\n')
    return { role: m.role, content: images.length ? [{ type: 'text' as const, text }, ...images] : text }
  }).reverse()
}
