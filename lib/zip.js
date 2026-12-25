/**
 * Minimal zip reader and writer, used by the offline archive.
 *
 * The plugin keeps no runtime dependency, so the format is implemented on top
 * of `node:zlib`: store and deflate entries, the local header plus the central
 * directory, and CRC32. Only the subset the plugin itself writes is accepted on
 * read (UTF-8 names, no encryption, no zip64, no multi-volume), because an
 * archive is a file a person can hand to another machine — it is untrusted
 * input and every constraint here is deliberate.
 *
 * Entries are written in the order given, with a fixed DOS timestamp so the
 * same snapshot produces the same bytes on every machine. Empty directories are
 * written as entries whose name ends in `/`.
 */
import { lstat, open, readFile, rm } from 'node:fs/promises'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

/** A zip the plugin refuses to read or write, with a stable reason. */
export class ZipError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.name = 'ZipError'
    this.code = code
  }
}

/**
 * Bounds that keep one archive from exhausting this machine.
 *
 * A profile holds configuration files and the plugin data a person selected;
 * the numbers are generous for that, and a larger tree has git or WebDAV as the
 * supported channel instead of an in-memory zip.
 */
export const ZIP_LIMITS = Object.freeze({
  entries: 50_000,
  entryBytes: 256 * 1024 * 1024,
  totalBytes: 1024 * 1024 * 1024,
  archiveBytes: 512 * 1024 * 1024,
  nameBytes: 1024,
})

/** The signature of the end-of-central-directory record. */
const EOCD_SIGNATURE = 0x06054b50
/** The signature of one central-directory header. */
const CENTRAL_SIGNATURE = 0x02014b50
/** The signature of one local file header. */
const LOCAL_SIGNATURE = 0x04034b50
/** Bit 0 of the general-purpose flags marks an encrypted entry. */
const FLAG_ENCRYPTED = 0x0001
/** Bit 11 declares UTF-8 file names. */
const FLAG_UTF8 = 0x0800
/** A fixed DOS date and time: 1980-01-01 00:00, the zip epoch. */
const DOS_DATE = 0x0021
const DOS_TIME = 0x0000
const METHOD_STORE = 0
const METHOD_DEFLATE = 8

/** The CRC32 lookup table, built once on first use. */
let crcTable

/** @returns {Uint32Array} */
function table() {
  if (crcTable !== undefined) return crcTable
  const values = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    values[index] = value >>> 0
  }
  crcTable = values
  return values
}

/**
 * CRC32 of a byte sequence, as the zip format stores it.
 *
 * @param {Uint8Array} bytes
 * @returns {number} an unsigned 32-bit checksum
 */
export function crc32(bytes) {
  const values = table()
  let crc = 0xffffffff
  for (let index = 0; index < bytes.length; index += 1) {
    crc = values[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Prove one entry name is a plain relative POSIX path.
 *
 * The writer and the reader share this rule: a name with a backslash, a drive
 * letter, an absolute prefix, an empty segment or `..` is never written and
 * never trusted on read, so an archive cannot place a file outside the tree it
 * is unpacked into.
 *
 * @param {string} name
 * @returns {string} the name with one trailing slash removed
 */
export function assertEntryName(name) {
  if (typeof name !== 'string' || name.length === 0) {
    throw new ZipError('unsafe-name', 'the archive contains an entry with an empty name')
  }
  if (Buffer.byteLength(name, 'utf8') > ZIP_LIMITS.nameBytes) {
    throw new ZipError('unsafe-name', 'an archive entry name is too long')
  }
  for (let index = 0; index < name.length; index += 1) {
    if (name.charCodeAt(index) < 32) {
      throw new ZipError('unsafe-name', 'an archive entry name contains a control character')
    }
  }
  const plain = name.endsWith('/') ? name.slice(0, -1) : name
  if (plain.length === 0) throw new ZipError('unsafe-name', 'the archive contains an empty directory name')
  if (plain.includes('\\')) throw new ZipError('unsafe-name', 'an archive entry name contains a backslash')
  if (plain.startsWith('/') || /^[A-Za-z]:/.test(plain)) {
    throw new ZipError('unsafe-name', 'an archive entry name is an absolute path')
  }
  for (const segment of plain.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new ZipError('unsafe-name', 'an archive entry name escapes the archive root')
    }
  }
  return plain
}

/**
 * Write one archive to disk.
 *
 * @param {string} target - absolute path of the `.zip` file.
 * @param {Array<{ name: string, data?: Uint8Array }>} entries - files in order; a
 *   name ending in `/` is an empty directory and carries no data.
 * @returns {Promise<{ entries: number, bytes: number, uncompressedBytes: number }>}
 */
export async function writeZipFile(target, entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ZipError('empty-archive', 'an archive needs at least one entry')
  }
  if (entries.length > ZIP_LIMITS.entries) {
    throw new ZipError('too-many-entries', 'the archive has too many entries')
  }
  const seen = new Set()
  /** @type {Array<{ name: string, offset: number, crc: number, method: number, compressed: number, uncompressed: number, directory: boolean }>} */
  const central = []
  let uncompressedBytes = 0

  await rm(target, { force: true })
  const handle = await open(target, 'w')
  let offset = 0
  try {
    for (const entry of entries) {
      const plain = assertEntryName(entry.name)
      if (seen.has(plain)) throw new ZipError('duplicate-entry', 'the archive names one entry twice')
      seen.add(plain)
      const directory = entry.name.endsWith('/')
      if (directory && entry.data !== undefined && entry.data.length > 0) {
        throw new ZipError('invalid-entry', 'a directory entry cannot carry data')
      }
      const data = directory ? Buffer.alloc(0) : Buffer.from(entry.data ?? [])
      if (data.length > ZIP_LIMITS.entryBytes) {
        throw new ZipError('entry-too-large', 'one file in the archive is larger than the per-file limit')
      }
      uncompressedBytes += data.length
      if (uncompressedBytes > ZIP_LIMITS.totalBytes) {
        throw new ZipError('archive-too-large', 'the archive is larger than the total-size limit')
      }
      const checksum = crc32(data)
      const deflated = directory ? Buffer.alloc(0) : deflateRawSync(data, { level: 9 })
      const useDeflate = !directory && deflated.length < data.length
      const method = directory ? METHOD_STORE : useDeflate ? METHOD_DEFLATE : METHOD_STORE
      const body = directory ? Buffer.alloc(0) : useDeflate ? deflated : data
      if (body.length > 0xfffffffe || data.length > 0xfffffffe) {
        throw new ZipError('entry-too-large', 'an archive entry is too large for the zip format')
      }
      const name = Buffer.from(entry.name, 'utf8')
      const local = Buffer.alloc(30)
      local.writeUInt32LE(LOCAL_SIGNATURE, 0)
      local.writeUInt16LE(20, 4)
      local.writeUInt16LE(FLAG_UTF8, 6)
      local.writeUInt16LE(method, 8)
      local.writeUInt16LE(DOS_TIME, 10)
      local.writeUInt16LE(DOS_DATE, 12)
      local.writeUInt32LE(checksum, 14)
      local.writeUInt32LE(body.length, 18)
      local.writeUInt32LE(data.length, 22)
      local.writeUInt16LE(name.length, 26)
      local.writeUInt16LE(0, 28)
      await handle.write(local)
      await handle.write(name)
      if (body.length > 0) await handle.write(body)
      central.push({
        name: entry.name,
        offset,
        crc: checksum,
        method,
        compressed: body.length,
        uncompressed: data.length,
        directory,
      })
      offset += local.length + name.length + body.length
    }

    const centralOffset = offset
    for (const entry of central) {
      const name = Buffer.from(entry.name, 'utf8')
      const header = Buffer.alloc(46)
      header.writeUInt32LE(CENTRAL_SIGNATURE, 0)
      header.writeUInt16LE(20, 4)
      header.writeUInt16LE(20, 6)
      header.writeUInt16LE(FLAG_UTF8, 8)
      header.writeUInt16LE(entry.method, 10)
      header.writeUInt16LE(DOS_TIME, 12)
      header.writeUInt16LE(DOS_DATE, 14)
      header.writeUInt32LE(entry.crc, 16)
      header.writeUInt32LE(entry.compressed, 20)
      header.writeUInt32LE(entry.uncompressed, 24)
      header.writeUInt16LE(name.length, 28)
      header.writeUInt16LE(0, 30)
      header.writeUInt16LE(0, 32)
      header.writeUInt16LE(0, 34)
      header.writeUInt16LE(0, 36)
      header.writeUInt32LE(entry.directory ? 0x10 : 0, 38)
      header.writeUInt32LE(entry.offset, 42)
      await handle.write(header)
      await handle.write(name)
      offset += header.length + name.length
    }

    const centralSize = offset - centralOffset
    const end = Buffer.alloc(22)
    end.writeUInt32LE(EOCD_SIGNATURE, 0)
    end.writeUInt16LE(0, 4)
    end.writeUInt16LE(0, 6)
    end.writeUInt16LE(central.length, 8)
    end.writeUInt16LE(central.length, 10)
    end.writeUInt32LE(centralSize, 12)
    end.writeUInt32LE(centralOffset, 16)
    end.writeUInt16LE(0, 20)
    await handle.write(end)
    offset += end.length
    await handle.close()
    return { entries: central.length, bytes: offset, uncompressedBytes }
  } catch (error) {
    await handle.close().catch(() => undefined)
    await rm(target, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Read one archive file into memory.
 *
 * @param {string} source - absolute path of the `.zip` file.
 * @returns {Promise<{ entries: Array<{ name: string, directory: boolean, data: Buffer }>, bytes: number }>}
 */
export async function readZipFile(source) {
  let info
  try {
    info = await lstat(source)
  } catch {
    throw new ZipError('missing', 'the archive file cannot be read')
  }
  if (!info.isFile()) throw new ZipError('not-a-file', 'the archive path is not a regular file')
  if (info.size === 0) throw new ZipError('corrupt', 'the archive file is empty')
  if (info.size > ZIP_LIMITS.archiveBytes) {
    throw new ZipError('archive-too-large', 'the archive is larger than the supported size')
  }
  return readZip(await readFile(source))
}

/**
 * Parse zip bytes.
 *
 * @param {Uint8Array} bytes
 * @returns {{ entries: Array<{ name: string, directory: boolean, data: Buffer }>, bytes: number }}
 */
export function readZip(bytes) {
  const buffer = Buffer.from(bytes)
  if (buffer.length < 22) throw new ZipError('corrupt', 'the file is too small to be a zip archive')
  const end = findEndRecord(buffer)
  const disk = buffer.readUInt16LE(end + 4)
  const centralDisk = buffer.readUInt16LE(end + 6)
  const entriesOnDisk = buffer.readUInt16LE(end + 8)
  const entriesTotal = buffer.readUInt16LE(end + 10)
  const centralSize = buffer.readUInt32LE(end + 12)
  const centralOffset = buffer.readUInt32LE(end + 16)
  const commentLength = buffer.readUInt16LE(end + 20)
  if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== entriesTotal) {
    throw new ZipError('unsupported', 'multi-volume archives are not supported')
  }
  if (entriesTotal === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new ZipError('unsupported', 'zip64 archives are not supported')
  }
  if (entriesTotal > ZIP_LIMITS.entries) {
    throw new ZipError('too-many-entries', 'the archive has too many entries')
  }
  if (end + 22 + commentLength > buffer.length) {
    throw new ZipError('corrupt', 'the archive end record is truncated')
  }
  if (centralOffset + centralSize > end) {
    throw new ZipError('corrupt', 'the archive central directory is out of bounds')
  }

  const entries = []
  const seen = new Set()
  let totalUncompressed = 0
  let cursor = centralOffset
  for (let index = 0; index < entriesTotal; index += 1) {
    if (cursor + 46 > centralOffset + centralSize) {
      throw new ZipError('corrupt', 'the archive central directory is truncated')
    }
    if (buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
      throw new ZipError('corrupt', 'the archive central directory is malformed')
    }
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const checksum = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLengthEntry = buffer.readUInt16LE(cursor + 32)
    const startDisk = buffer.readUInt16LE(cursor + 34)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const headerEnd = cursor + 46 + nameLength + extraLength + commentLengthEntry
    if (headerEnd > centralOffset + centralSize) {
      throw new ZipError('corrupt', 'an archive entry header is truncated')
    }
    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new ZipError('unsupported', 'encrypted archives are not supported')
    }
    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      throw new ZipError('unsupported', 'the archive uses a compression method this plugin does not read')
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new ZipError('unsupported', 'zip64 archives are not supported')
    }
    if (startDisk !== 0) throw new ZipError('unsupported', 'multi-volume archives are not supported')
    if (uncompressedSize > ZIP_LIMITS.entryBytes) {
      throw new ZipError('entry-too-large', 'one file in the archive is larger than the per-file limit')
    }
    totalUncompressed += uncompressedSize
    if (totalUncompressed > ZIP_LIMITS.totalBytes) {
      throw new ZipError('archive-too-large', 'the archive expands past the total-size limit')
    }
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength)
    assertEntryName(name)
    const plain = name.endsWith('/') ? name.slice(0, -1) : name
    if (seen.has(plain)) throw new ZipError('duplicate-entry', 'the archive names one entry twice')
    seen.add(plain)
    if (localOffset + 30 > buffer.length) throw new ZipError('corrupt', 'an archive entry lies outside the file')
    if (buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
      throw new ZipError('corrupt', 'an archive entry header is malformed')
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buffer.length) throw new ZipError('corrupt', 'an archive entry is truncated')
    const localName = buffer.toString('utf8', localOffset + 30, localOffset + 30 + localNameLength)
    if (localName !== name) throw new ZipError('corrupt', 'an archive entry header disagrees with the central directory')
    const compressed = buffer.subarray(dataStart, dataEnd)
    let data
    if (method === METHOD_STORE) {
      data = Buffer.from(compressed)
    } else {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: Math.max(1, uncompressedSize + 1) })
      } catch {
        throw new ZipError('corrupt', 'an archive entry cannot be decompressed')
      }
    }
    if (data.length !== uncompressedSize) {
      throw new ZipError('corrupt', 'an archive entry has an unexpected size')
    }
    if (crc32(data) !== checksum) {
      throw new ZipError('corrupt', 'an archive entry failed its checksum')
    }
    entries.push({ name, directory: name.endsWith('/'), data })
    cursor = headerEnd
  }
  return { entries, bytes: buffer.length }
}

/**
 * Locate the end-of-central-directory record, which may carry a comment.
 *
 * @param {Buffer} buffer
 * @returns {number} the offset of the record
 */
function findEndRecord(buffer) {
  const lowest = Math.max(0, buffer.length - 22 - 0xffff)
  for (let offset = buffer.length - 22; offset >= lowest; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) return offset
  }
  throw new ZipError('corrupt', 'the file is not a zip archive')
}

/**
 * Read a few named entries of one archive without reading the whole file.
 *
 * Listing an archive folder only needs the marker and the manifest of each
 * zip, so this reads the end record, the central directory and the named
 * entries. The same rules as {@link readZip} apply to what it reads: no
 * encryption, no zip64, store or deflate only, checksums verified.
 *
 * @param {string} source - absolute path of the `.zip` file.
 * @param {readonly string[]} names - entry names to return.
 * @returns {Promise<{ entries: Map<string, Buffer>, bytes: number, count: number }>}
 */
export async function readZipEntries(source, names) {
  let info
  try {
    info = await lstat(source)
  } catch {
    throw new ZipError('missing', 'the archive file cannot be read')
  }
  if (!info.isFile()) throw new ZipError('not-a-file', 'the archive path is not a regular file')
  if (info.size < 22) throw new ZipError('corrupt', 'the file is too small to be a zip archive')
  if (info.size > ZIP_LIMITS.archiveBytes) {
    throw new ZipError('archive-too-large', 'the archive is larger than the supported size')
  }
  const wanted = new Set(names)
  const handle = await open(source, 'r')
  try {
    const read = async (offset, length) => {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, offset)
      if (bytesRead !== length) throw new ZipError('corrupt', 'the archive is truncated')
      return buffer
    }
    const tailLength = Math.min(info.size, 22 + 0xffff)
    const tailBuffer = await read(info.size - tailLength, tailLength)
    const end = findEndRecord(tailBuffer)
    const entriesTotal = tailBuffer.readUInt16LE(end + 10)
    const centralSize = tailBuffer.readUInt32LE(end + 12)
    const centralOffset = tailBuffer.readUInt32LE(end + 16)
    if (tailBuffer.readUInt16LE(end + 4) !== 0 || tailBuffer.readUInt16LE(end + 6) !== 0) {
      throw new ZipError('unsupported', 'multi-volume archives are not supported')
    }
    if (entriesTotal === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
      throw new ZipError('unsupported', 'zip64 archives are not supported')
    }
    if (entriesTotal > ZIP_LIMITS.entries) throw new ZipError('too-many-entries', 'the archive has too many entries')
    if (centralOffset + centralSize > info.size) {
      throw new ZipError('corrupt', 'the archive central directory is out of bounds')
    }
    const central = await read(centralOffset, centralSize)
    /** @type {Map<string, Buffer>} */
    const found = new Map()
    let cursor = 0
    for (let index = 0; index < entriesTotal; index += 1) {
      if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
        throw new ZipError('corrupt', 'the archive central directory is malformed')
      }
      const flags = central.readUInt16LE(cursor + 8)
      const method = central.readUInt16LE(cursor + 10)
      const checksum = central.readUInt32LE(cursor + 16)
      const compressedSize = central.readUInt32LE(cursor + 20)
      const uncompressedSize = central.readUInt32LE(cursor + 24)
      const nameLength = central.readUInt16LE(cursor + 28)
      const extraLength = central.readUInt16LE(cursor + 30)
      const commentLength = central.readUInt16LE(cursor + 32)
      const localOffset = central.readUInt32LE(cursor + 42)
      const headerEnd = cursor + 46 + nameLength + extraLength + commentLength
      if (headerEnd > central.length) throw new ZipError('corrupt', 'an archive entry header is truncated')
      const name = central.toString('utf8', cursor + 46, cursor + 46 + nameLength)
      cursor = headerEnd
      if (!wanted.has(name) || found.has(name)) continue
      if ((flags & FLAG_ENCRYPTED) !== 0) throw new ZipError('unsupported', 'encrypted archives are not supported')
      if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
        throw new ZipError('unsupported', 'the archive uses a compression method this plugin does not read')
      }
      if (uncompressedSize > ZIP_LIMITS.entryBytes) {
        throw new ZipError('entry-too-large', 'one file in the archive is larger than the per-file limit')
      }
      const local = await read(localOffset, 30)
      if (local.readUInt32LE(0) !== LOCAL_SIGNATURE) throw new ZipError('corrupt', 'an archive entry header is malformed')
      const dataStart = localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
      if (dataStart + compressedSize > info.size) throw new ZipError('corrupt', 'an archive entry is truncated')
      const compressed = compressedSize === 0 ? Buffer.alloc(0) : await read(dataStart, compressedSize)
      let data
      if (method === METHOD_STORE) {
        data = compressed
      } else {
        try {
          data = inflateRawSync(compressed, { maxOutputLength: Math.max(1, uncompressedSize + 1) })
        } catch {
          throw new ZipError('corrupt', 'an archive entry cannot be decompressed')
        }
      }
      if (data.length !== uncompressedSize || crc32(data) !== checksum) {
        throw new ZipError('corrupt', 'an archive entry failed its checksum')
      }
      found.set(name, data)
    }
    return { entries: found, bytes: info.size, count: entriesTotal }
  } finally {
    await handle.close()
  }
}
