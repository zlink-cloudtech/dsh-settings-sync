/**
 * A small in-process WebDAV server for the integration tests.
 *
 * It stores collections as directories under one root and answers the methods
 * this plugin sends: GET, HEAD, PUT, DELETE, MKCOL and PROPFIND (Depth 0, 1 and
 * infinity). Authentication is optional HTTP Basic, ETags are content digests,
 * and `failNext` / `failPath` inject one of the failures the transport has to
 * classify. It deliberately stops there: this is a test double, not a WebDAV
 * implementation.
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

/** @param {Buffer | string} value @returns {string} */
function sha1(value) {
  return createHash('sha1').update(value).digest('hex')
}

/** @param {string} text @returns {string} */
function escapeXml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Start one fake WebDAV server on a free loopback port.
 *
 * @param {{ username?: string, password?: string, root?: string }} [options]
 *   `root` is the directory the server reads and writes; omit it and the server
 *   creates (and removes on `close()`) a temporary one.
 * @returns {Promise<{
 *   url: string, port: number, files: string, root: string,
 *   log: Array<{ method: string, path: string, status: number }>,
 *   close: () => Promise<void>,
 *   failNext: (method: string, status: number) => void,
 *   failPath: (pathPrefix: string, status: number) => void,
 *   reset: () => Promise<void>,
 * }>}
 */
export async function startWebdav(options = {}) {
  const username = typeof options.username === 'string' ? options.username : ''
  const password = typeof options.password === 'string' ? options.password : ''
  let storage = typeof options.root === 'string' ? options.root : ''
  let owned = false
  if (storage === '') {
    storage = await mkdtemp(path.join(os.tmpdir(), 'dsh-settings-sync-webdav-'))
    owned = true
  } else {
    await mkdir(storage, { recursive: true })
  }
  const absoluteStorage = path.resolve(storage)
  /** @type {Array<{ method: string, path: string, status: number }>} */
  const log = []
  /** @type {Array<{ method: string | null, pathPrefix: string | null, status: number }>} */
  let failures = []
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set()

  /** @param {string} pathname @returns {string | undefined} */
  function resolvePath(pathname) {
    const segments = pathname.split('/').filter(Boolean)
    const safe = []
    for (const segment of segments) {
      if (segment === '..' || segment === '.') return undefined
      safe.push(segment)
    }
    return path.join(absoluteStorage, ...safe)
  }

  /** @param {string} relative @param {boolean} isCollection @returns {string} */
  function hrefFor(relative, isCollection) {
    const encoded = relative.split('/').filter(Boolean).map((segment) => encodeURIComponent(segment)).join('/')
    const pathname = encoded === '' ? '/' : `/${encoded}`
    if (!isCollection) return pathname
    return pathname.endsWith('/') ? pathname : `${pathname}/`
  }

  /**
   * @param {string} absolute
   * @returns {Promise<{ href: string, isCollection: boolean, etag?: string }>}
   */
  async function describeEntry(absolute) {
    const info = await stat(absolute)
    const relative = path.relative(absoluteStorage, absolute).split(path.sep).join('/')
    if (info.isDirectory()) return { href: hrefFor(relative, true), isCollection: true }
    const content = await readFile(absolute)
    return { href: hrefFor(relative, false), isCollection: false, etag: `"${sha1(content)}"` }
  }

  /**
   * @param {string} absolute @param {string} depth
   * @returns {Promise<Array<{ href: string, isCollection: boolean, etag?: string }>>}
   */
  async function collectEntries(absolute, depth) {
    const entries = [await describeEntry(absolute)]
    const info = await stat(absolute)
    if (!info.isDirectory() || depth === '0') return entries
    const children = await readdir(absolute, { withFileTypes: true })
    for (const child of children) {
      const childAbsolute = path.join(absolute, child.name)
      if (depth === 'infinity') {
        entries.push(...(await collectEntries(childAbsolute, 'infinity')))
      } else {
        entries.push(await describeEntry(childAbsolute))
      }
    }
    return entries
  }

  /**
   * @param {Array<{ href: string, isCollection: boolean, etag?: string }>} entries
   * @returns {string}
   */
  function multistatus(entries) {
    const rows = entries.map((entry) => {
      const resourceType = entry.isCollection
        ? '<D:resourcetype><D:collection/></D:resourcetype>'
        : '<D:resourcetype/>'
      const etag = entry.etag === undefined ? '' : `<D:getetag>${escapeXml(entry.etag)}</D:getetag>`
      return [
        '<D:response>',
        `<D:href>${escapeXml(entry.href)}</D:href>`,
        '<D:propstat><D:status>HTTP/1.1 200 OK</D:status><D:prop>',
        resourceType,
        etag,
        '</D:prop></D:propstat></D:response>',
      ].join('')
    })
    return `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">${rows.join('')}</D:multistatus>`
  }

  /** @param {unknown} value @returns {string} */
  function failureMethod(value) {
    return String(value ?? '').toUpperCase()
  }

  /**
   * Match one injected failure; a rule is consumed when it fires.
   *
   * @param {string} method @param {string} pathname
   * @returns {number | undefined}
   */
  function takeFailure(method, pathname) {
    for (let index = 0; index < failures.length; index += 1) {
      const rule = failures[index]
      if (rule.method !== null && rule.method !== method) continue
      if (rule.pathPrefix !== null && !pathname.startsWith(rule.pathPrefix)) continue
      failures.splice(index, 1)
      return rule.status
    }
    return undefined
  }

  /** @param {http.IncomingMessage} request @returns {Promise<Buffer>} */
  async function readBody(request) {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    return Buffer.concat(chunks)
  }

  /**
   * @param {http.ServerResponse} response
   * @param {{ method: string, pathname: string, status: number, headers?: Record<string, string>, body?: Buffer | string }} reply
   */
  function respond(response, reply) {
    const headers = { ...(reply.headers ?? {}) }
    if (reply.body !== undefined) {
      headers['Content-Length'] = String(Buffer.byteLength(reply.body))
    }
    response.writeHead(reply.status, headers)
    if (reply.method === 'HEAD' || reply.body === undefined) response.end()
    else response.end(reply.body)
    log.push({ method: reply.method, path: reply.pathname, status: reply.status })
  }

  /** @param {string} header @param {string} pin @returns {boolean} */
  function authorized(header) {
    if (username === '') return true
    if (typeof header !== 'string' || !header.startsWith('Basic ')) return false
    const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8')
    return decoded === `${username}:${password}`
  }

  /** @param {string} absolute @returns {Promise<import('node:fs').Stats | undefined>} */
  async function statOrUndefined(absolute) {
    try {
      return await stat(absolute)
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined
      throw error
    }
  }

  /** @param {string} absolute @returns {Promise<string | undefined>} */
  async function etagOf(absolute) {
    try {
      return `"${sha1(await readFile(absolute))}"`
    } catch {
      return undefined
    }
  }

  /** @param {http.IncomingMessage} request @param {http.ServerResponse} response */
  async function handle(request, response) {
    const method = String(request.method ?? 'GET').toUpperCase()
    let pathname
    try {
      pathname = decodeURIComponent(new URL(request.url ?? '/', url).pathname)
    } catch {
      respond(response, { method, pathname: '/', status: 400 })
      return
    }
    const absolute = resolvePath(pathname)
    if (absolute === undefined) {
      respond(response, { method, pathname, status: 403 })
      return
    }
    const injected = takeFailure(method, pathname)
    if (injected !== undefined) {
      respond(response, {
        method,
        pathname,
        status: injected,
        ...(injected === 401 ? { headers: { 'WWW-Authenticate': 'Basic realm="dsh-settings-sync test"' } } : {}),
      })
      return
    }
    if (!authorized(request.headers.authorization)) {
      respond(response, {
        method,
        pathname,
        status: 401,
        headers: { 'WWW-Authenticate': 'Basic realm="dsh-settings-sync test"' },
      })
      return
    }
    try {
      if (method === 'GET' || method === 'HEAD') {
        const info = await statOrUndefined(absolute)
        if (info === undefined) {
          respond(response, { method, pathname, status: 404 })
          return
        }
        if (info.isDirectory()) {
          respond(response, { method, pathname, status: 405 })
          return
        }
        const content = await readFile(absolute)
        respond(response, {
          method,
          pathname,
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream', ETag: `"${sha1(content)}"` },
          body: content,
        })
        return
      }
      if (method === 'PUT') {
        const body = await readBody(request)
        const info = await statOrUndefined(absolute)
        if (info?.isDirectory()) {
          respond(response, { method, pathname, status: 405 })
          return
        }
        const parent = await statOrUndefined(path.dirname(absolute))
        if (parent === undefined || !parent.isDirectory()) {
          respond(response, { method, pathname, status: 409 })
          return
        }
        const precondition = request.headers['if-match']
        if (typeof precondition === 'string' && precondition !== '') {
          const current = info === undefined ? undefined : await etagOf(absolute)
          if (current !== precondition) {
            respond(response, { method, pathname, status: 412 })
            return
          }
        }
        await writeFile(absolute, body)
        respond(response, {
          method,
          pathname,
          status: info === undefined ? 201 : 204,
          headers: { ETag: `"${sha1(body)}"` },
        })
        return
      }
      if (method === 'DELETE') {
        const info = await statOrUndefined(absolute)
        if (info === undefined) {
          respond(response, { method, pathname, status: 404 })
          return
        }
        await rm(absolute, { recursive: true, force: true })
        respond(response, { method, pathname, status: 204 })
        return
      }
      if (method === 'MKCOL') {
        const info = await statOrUndefined(absolute)
        if (info !== undefined) {
          respond(response, { method, pathname, status: 405 })
          return
        }
        const parent = await statOrUndefined(path.dirname(absolute))
        if (parent === undefined || !parent.isDirectory()) {
          respond(response, { method, pathname, status: 409 })
          return
        }
        await mkdir(absolute)
        respond(response, { method, pathname, status: 201 })
        return
      }
      if (method === 'PROPFIND') {
        const info = await statOrUndefined(absolute)
        if (info === undefined) {
          respond(response, { method, pathname, status: 404 })
          return
        }
        const depth = String(request.headers.depth ?? '0')
        const entries = await collectEntries(absolute, depth)
        const xml = multistatus(entries)
        respond(response, {
          method,
          pathname,
          status: 207,
          headers: { 'Content-Type': 'application/xml; charset=utf-8' },
          body: xml,
        })
        return
      }
      respond(response, { method, pathname, status: 405 })
    } catch {
      respond(response, { method, pathname, status: 500 })
    }
  }

  const server = http.createServer((request, response) => {
    handle(request, response).catch(() => {
      try {
        response.writeHead(500)
        response.end()
      } catch {
        // The client is gone; there is nobody left to tell.
      }
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const url = `http://127.0.0.1:${port}`

  return {
    url,
    port,
    files: absoluteStorage,
    root: absoluteStorage,
    log,
    async close() {
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      await new Promise((resolve) => server.close(resolve))
      if (owned) await rm(absoluteStorage, { recursive: true, force: true })
    },
    failNext(method, status) {
      failures.push({ method: failureMethod(method), pathPrefix: null, status })
    },
    failPath(pathPrefix, status) {
      failures.push({ method: null, pathPrefix: String(pathPrefix), status })
    },
    async reset() {
      log.length = 0
      failures = []
      const entries = await readdir(absoluteStorage, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        await rm(path.join(absoluteStorage, entry.name), { recursive: true, force: true })
      }
    },
  }
}
