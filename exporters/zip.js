// Minimal ZIP reader and writer on Node's built-in zlib, so exports need no
// extra dependency. Enough for manikin packages (LLEAP .thx themes) and the
// bulk-export bundle: stored or deflated entries, no encryption, no ZIP64
// (each entry and the whole archive under 4 GB).
//
// The writer produces what Laerdal's own files contain: version 2.0 entries,
// deflate, no extra fields, no data descriptors. Names are flagged UTF-8 only
// when they need it, so plain ASCII names look exactly like LLEAP's.

const zlib = require('zlib');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// MS-DOS date and time, in local time as ZIP tools expect.
function dosDateTime(date) {
  const d = date instanceof Date && !isNaN(date) ? date : new Date();
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  };
}

const LIMIT = 0xfffffffe;

// Writes a ZIP one entry at a time, so a caller can stream each entry out and
// let go of its data before building the next (the bulk export does this).
// add() and finish() return the Buffers to write, in order.
class ZipWriter {
  constructor() {
    this.offset = 0;
    this.count = 0;
    this.centrals = [];
    this.seen = new Set();
  }

  // entry: { name, data (Buffer|string), date?, store? }
  add(entry) {
    const name = String(entry.name).replace(/\\/g, '/');
    if (!name || name.startsWith('/') || name.split('/').includes('..')) throw new Error(`Unsafe name in zip: ${name}`);
    if (this.seen.has(name.toLowerCase())) throw new Error(`Duplicate name in zip: ${name}`);
    this.seen.add(name.toLowerCase());

    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    const deflated = entry.store ? null : zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated && deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    if (data.length > LIMIT || this.offset > LIMIT) throw new Error('Package too large for a ZIP file.');

    const nameBuf = Buffer.from(name, 'utf8');
    const utf8 = /[^\x20-\x7e]/.test(name);
    const flags = utf8 ? 0x0800 : 0;
    const method = useDeflate ? 8 : 0;
    const { time, date } = dosDateTime(entry.date);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by: MS-DOS, 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(this.offset, 42);

    this.centrals.push(central, nameBuf);
    this.offset += local.length + nameBuf.length + body.length;
    this.count++;
    return [local, nameBuf, body];
  }

  // The central directory and end record; call once, after the last add().
  finish() {
    const centralBuf = Buffer.concat(this.centrals);
    if (this.count > 0xffff || this.offset > LIMIT) throw new Error('Package too large for a ZIP file.');
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.count, 8);
    end.writeUInt16LE(this.count, 10);
    end.writeUInt32LE(centralBuf.length, 12);
    end.writeUInt32LE(this.offset, 16);
    return [centralBuf, end];
  }
}

// entries: [{ name, data (Buffer|string), date?, store? }]. Returns a Buffer.
function createZip(entries) {
  const zip = new ZipWriter();
  const parts = [];
  for (const entry of entries) parts.push(...zip.add(entry));
  parts.push(...zip.finish());
  return Buffer.concat(parts);
}

// Read a ZIP buffer into [{ name, data }]. Directory entries are skipped.
// Refuses encrypted entries, unknown methods and anything that would expand
// past `maxBytes` in total (a guard against zip bombs).
function readZip(buf, { maxBytes = 200 * 1024 * 1024, maxEntries = 2000 } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('Not a ZIP file.');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP file.');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count > maxEntries) throw new Error('The package has too many files.');

  const out = [];
  let total = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The ZIP file is damaged.');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen);
    // Without the UTF-8 flag, names are CP437; Laerdal's are ASCII, and
    // latin1 keeps any other byte readable.
    const name = rawName.toString(flags & 0x0800 ? 'utf8' : 'latin1');
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (flags & 0x1) throw new Error(`"${name}" is encrypted.`);
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('The ZIP file is damaged.');
    total += size;
    if (total > maxBytes) throw new Error('The package is too large to import.');
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const body = buf.subarray(start, start + compSize);
    let data;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) data = zlib.inflateRawSync(body, { maxOutputLength: Math.max(size, 1) });
    else throw new Error(`"${name}" uses an unsupported compression method.`);
    if (data.length !== size || crc32(data) !== crc) throw new Error(`"${name}" is damaged (checksum mismatch).`);
    out.push({ name, data });
  }
  return out;
}

module.exports = { createZip, ZipWriter, readZip, crc32 };
