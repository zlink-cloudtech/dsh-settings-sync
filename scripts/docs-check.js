/**
 * Documentation reference guard.
 *
 * A manual, the locale metadata that points at it, and the developer notes
 * only stay trustworthy while their references resolve. This checks the
 * Markdown links and `#anchors` of the repository documents, that every image a
 * manual embeds exists beside it, that the two language manuals keep the same
 * section structure and code blocks, and that each locale's `meta.detail` names
 * a Markdown file the package carries.
 *
 * `pnpm docs:check` runs it for the repository; tests pass a temporary root
 * so every failure mode is exercised without touching the real documents.
 */
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MANUALS = ['README.md', 'README-zh.md']
const DOCUMENTS = [...MANUALS, 'AGENTS.md', 'test/AGENTS.md']
const HEADING = /^(#{1,6})\s+(.*\S)\s*$/u
const FENCE = /^\s*(`{3,}|~{3,})/u
const LINK = /(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu
const INLINE_CODE = /`[^`]*`/gu
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/u

/**
 * GitHub's heading anchor for visible heading text.
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/[`*_~]/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/gu, '-')
}

/**
 * Split Markdown into lines, marking the ones inside a fenced code block.
 * @param {string} markdown
 * @returns {{ line: number, text: string, code: boolean }[]}
 */
function linesOf(markdown) {
  const result = []
  let fence = null
  const lines = markdown.split(/\r?\n/u)
  for (const [index, text] of lines.entries()) {
    const marker = FENCE.exec(text)?.[1]
    if (marker !== undefined) {
      if (fence === null) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null
      result.push({ line: index + 1, text: '', code: true })
      continue
    }
    result.push({ line: index + 1, text: fence === null ? text : '', code: fence !== null })
  }
  return result
}

/**
 * Headings a document declares, outside code blocks.
 * @param {string} markdown
 * @returns {{ level: number, text: string }[]}
 */
export function headingsOf(markdown) {
  const headings = []
  for (const line of linesOf(markdown)) {
    if (line.code) continue
    const match = HEADING.exec(line.text)
    if (match !== null) headings.push({ level: match[1].length, text: match[2].replace(/\s+#+$/u, '') })
  }
  return headings
}

/**
 * Every anchor a document exposes: heading slugs (duplicates get `-1`, `-2`)
 * and explicit `<a id="...">` anchors.
 * @param {string} markdown
 * @returns {Set<string>}
 */
export function anchorsOf(markdown) {
  const anchors = new Set()
  const seen = new Map()
  for (const heading of headingsOf(markdown)) {
    const base = slugify(heading.text)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    anchors.add(count === 0 ? base : `${base}-${count}`)
  }
  for (const match of markdown.matchAll(/<a\s+(?:id|name)="([^"]+)"/gu)) anchors.add(match[1])
  return anchors
}

/**
 * Markdown links outside code blocks and images.
 * @param {string} markdown
 * @returns {{ line: number, target: string }[]}
 */
export function linksOf(markdown) {
  const links = []
  for (const line of linesOf(markdown)) {
    if (line.code) continue
    const text = line.text.replace(INLINE_CODE, '')
    for (const match of text.matchAll(LINK)) {
      if (match[1] === '!') continue
      links.push({ line: line.line, target: match[3] })
    }
  }
  return links
}

/**
 * Markdown images outside code blocks.
 * @param {string} markdown
 * @returns {{ line: number, target: string }[]}
 */
export function imagesOf(markdown) {
  const images = []
  for (const line of linesOf(markdown)) {
    if (line.code) continue
    const text = line.text.replace(INLINE_CODE, '')
    for (const match of text.matchAll(LINK)) {
      if (match[1] !== '!') continue
      images.push({ line: line.line, target: match[3] })
    }
  }
  return images
}

/**
 * The fenced code blocks of a document, one string per block.
 * @param {string} markdown
 * @returns {string[]}
 */
export function fencesOf(markdown) {
  const raw = markdown.split(/\r?\n/u)
  const blocks = []
  let fence = null
  let current = []
  for (const text of raw) {
    const marker = FENCE.exec(text)?.[1]
    if (fence === null) {
      if (marker !== undefined) {
        fence = marker
        current = []
      }
      continue
    }
    if (marker !== undefined && marker[0] === fence[0] && marker.length >= fence.length) {
      blocks.push(current.join('\n'))
      fence = null
      continue
    }
    current.push(text)
  }
  if (fence !== null) blocks.push(current.join('\n'))
  return blocks
}

/** Percent-decode a path or fragment, keeping an undecodable value literal. */
function decode(value) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * Check every relative link and same-document anchor.
 * @param {{ root: string, documents?: string[] }} options
 * @returns {Promise<{ file: string, line: number, message: string }[]>}
 */
export async function checkLinks({ root, documents = DOCUMENTS }) {
  const errors = []
  const cache = new Map()
  /** @param {string} file */
  const anchorsFor = async (file) => {
    const cached = cache.get(file)
    if (cached !== undefined) return cached
    const markdown = await readFile(file, 'utf8')
    const anchors = anchorsOf(markdown)
    cache.set(file, anchors)
    return anchors
  }
  for (const document of documents) {
    const file = path.resolve(root, document)
    let markdown
    try {
      markdown = await readFile(file, 'utf8')
    } catch {
      errors.push({ file: document, line: 0, message: 'document does not exist' })
      continue
    }
    for (const link of linksOf(markdown)) {
      const target = link.target.startsWith('<') ? link.target.slice(1, -1) : link.target
      const hash = target.indexOf('#')
      const rawPath = hash === -1 ? target : target.slice(0, hash)
      const fragment = hash === -1 ? '' : decode(target.slice(hash + 1))
      if (rawPath !== '' && (SCHEME.test(rawPath) || rawPath.startsWith('//'))) continue
      const targetFile = rawPath === '' ? file : path.resolve(path.dirname(file), decode(rawPath))
      const relative = path.relative(root, targetFile)
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        errors.push({ file: document, line: link.line, message: `${target} leaves the repository` })
        continue
      }
      if (rawPath !== '') {
        try {
          await readFile(targetFile)
        } catch {
          errors.push({ file: document, line: link.line, message: `${target} names a file that does not exist` })
          continue
        }
      }
      if (fragment === '') {
        if (hash !== -1) errors.push({ file: document, line: link.line, message: `${target} has an empty anchor` })
        continue
      }
      if (!targetFile.endsWith('.md')) continue
      const anchors = await anchorsFor(targetFile)
      if (!anchors.has(fragment.toLowerCase())) {
        errors.push({ file: document, line: link.line, message: `${target} names a section that does not exist` })
      }
    }
  }
  return errors
}

/**
 * Check that both manuals carry the same section structure and code blocks.
 * @param {{ root: string }} options
 * @returns {Promise<{ file: string, line: number, message: string }[]>}
 */
export async function checkManuals({ root }) {
  const errors = []
  const contents = []
  for (const manual of MANUALS) {
    try {
      contents.push(await readFile(path.resolve(root, manual), 'utf8'))
    } catch {
      errors.push({ file: manual, line: 0, message: 'manual does not exist' })
    }
  }
  if (errors.length > 0) return errors
  const [english, chinese] = contents
  const englishHeads = headingsOf(english)
  const chineseHeads = headingsOf(chinese)
  const levels = (heads) => heads.map((heading) => heading.level).join(',')
  if (levels(englishHeads) !== levels(chineseHeads)) {
    errors.push({
      file: MANUALS[1],
      line: 0,
      message: `section structure differs from ${MANUALS[0]}: ${levels(englishHeads)} vs ${levels(chineseHeads)}`,
    })
  }
  const englishFences = fencesOf(english)
  const chineseFences = fencesOf(chinese)
  if (englishFences.length !== chineseFences.length) {
    errors.push({
      file: MANUALS[1],
      line: 0,
      message: `code block count differs from ${MANUALS[0]}: ${englishFences.length} vs ${chineseFences.length}`,
    })
  } else {
    for (const [index, block] of englishFences.entries()) {
      if (block !== chineseFences[index]) {
        errors.push({ file: MANUALS[1], line: 0, message: `code block ${index + 1} differs from ${MANUALS[0]}` })
      }
    }
  }
  return errors
}

/**
 * Check that every local image a document embeds exists inside the repository.
 *
 * A manual is also the bundle's detail page, and the Host serves those images
 * from the package: a renamed or deleted screenshot leaves a broken preview
 * that no link check would catch.
 *
 * @param {{ root: string, documents?: string[] }} options
 * @returns {Promise<{ file: string, line: number, message: string }[]>}
 */
export async function checkImages({ root, documents = DOCUMENTS }) {
  const errors = []
  for (const document of documents) {
    const file = path.resolve(root, document)
    let markdown
    try {
      markdown = await readFile(file, 'utf8')
    } catch {
      // A missing document is checkLinks' finding, not an image problem.
      continue
    }
    for (const image of imagesOf(markdown)) {
      const target = image.target.startsWith('<') ? image.target.slice(1, -1) : image.target
      if (target === '') {
        errors.push({ file: document, line: image.line, message: 'an image needs a path' })
        continue
      }
      if (SCHEME.test(target) || target.startsWith('//')) continue
      const targetFile = path.resolve(path.dirname(file), decode(target))
      const relative = path.relative(path.resolve(root), targetFile)
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        errors.push({ file: document, line: image.line, message: `${target} leaves the repository` })
        continue
      }
      try {
        await readFile(targetFile)
      } catch {
        errors.push({ file: document, line: image.line, message: `${target} names an image that does not exist` })
      }
    }
  }
  return errors
}

/**
 * Check that every locale points at a Markdown document the package ships.
 * @param {{ root: string }} options
 * @returns {Promise<{ file: string, line: number, message: string }[]>}
 */
export async function checkLocales({ root }) {
  const errors = []
  let names
  try {
    names = (await readdir(path.resolve(root, 'locale'))).filter((name) => name.endsWith('.json')).sort()
  } catch {
    return [{ file: 'locale', line: 0, message: 'locale directory does not exist' }]
  }
  for (const name of names) {
    const file = `locale/${name}`
    const raw = await readFile(path.resolve(root, file), 'utf8')
    let meta
    try {
      meta = JSON.parse(raw)?.meta
    } catch (error) {
      errors.push({ file, line: 0, message: `not valid JSON: ${error.message}` })
      continue
    }
    const detail = meta?.detail
    if (typeof detail !== 'string' || detail.trim() === '') {
      errors.push({ file, line: 0, message: 'meta.detail must name the manual for this language' })
      continue
    }
    if (detail.startsWith('/') || detail.includes('\\') || detail.split('/').some((part) => part === '' || part === '.' || part === '..')) {
      errors.push({ file, line: 0, message: `meta.detail must be a relative path inside the package: ${detail}` })
      continue
    }
    if (!/\.(?:md|markdown)$/iu.test(detail)) {
      errors.push({ file, line: 0, message: `meta.detail must name a Markdown file: ${detail}` })
      continue
    }
    try {
      const document = await readFile(path.resolve(root, detail), 'utf8')
      if (document.trim() === '') errors.push({ file, line: 0, message: `${detail} is empty` })
    } catch {
      errors.push({ file, line: 0, message: `${detail}, named by meta.detail, does not exist` })
    }
  }
  return errors
}

/**
 * Run every documentation check for one package root.
 * @param {{ root: string }} options
 * @returns {Promise<{ errors: { file: string, line: number, message: string }[] }>}
 */
export async function run({ root }) {
  const errors = [
    ...(await checkManuals({ root })),
    ...(await checkLocales({ root })),
    ...(await checkLinks({ root })),
    ...(await checkImages({ root })),
  ]
  return { errors }
}

const here = fileURLToPath(import.meta.url)
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === here) {
  const root = process.argv[2] === undefined ? path.resolve(path.dirname(here), '..') : path.resolve(process.argv[2])
  const { errors } = await run({ root })
  if (errors.length === 0) {
    console.log('docs:check: links, images, anchors, bilingual structure and meta.detail agree')
  } else {
    for (const error of errors) console.error(`${error.file}${error.line === 0 ? '' : `:${error.line}`}: ${error.message}`)
    process.exitCode = 1
  }
}
