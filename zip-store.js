/**
 * Minimal STORE-only ZIP writer and reader for this studio's plan.json. No CDN.
 * Usage: ZipStore.build([{ name: 'a.txt', data: 'hello' | Uint8Array | Blob }]) → Promise<Blob>
 */
(function (global) {
  'use strict';

  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function u16(n) {
    const b = new Uint8Array(2);
    b[0] = n & 0xff; b[1] = (n >>> 8) & 0xff;
    return b;
  }
  function u32(n) {
    const b = new Uint8Array(4);
    b[0] = n & 0xff; b[1] = (n >>> 8) & 0xff;
    b[2] = (n >>> 16) & 0xff; b[3] = (n >>> 24) & 0xff;
    return b;
  }

  function encName(name) {
    // Prefer UTF-8; set general-purpose bit 11
    return new TextEncoder().encode(String(name).replace(/\\/g, '/'));
  }

  async function toU8(data) {
    if (data == null) return new Uint8Array(0);
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      const ab = await data.arrayBuffer();
      return new Uint8Array(ab);
    }
    if (typeof data === 'string') return new TextEncoder().encode(data);
    return new TextEncoder().encode(String(data));
  }

  function concat(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  /**
   * @param {{ name: string, data: any }[]} files
   * @returns {Promise<Blob>}
   */
  async function build(files) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    const list = files || [];

    for (const f of list) {
      const nameBytes = encName(f.name || 'file');
      const data = await toU8(f.data);
      const crc = crc32(data);
      const size = data.length;
      // local header
      const local = concat([
        u32(0x04034b50),
        u16(20),          // version needed
        u16(0x0800),      // UTF-8 flag
        u16(0),           // method STORE
        u16(0), u16(0),   // time/date
        u32(crc),
        u32(size),
        u32(size),
        u16(nameBytes.length),
        u16(0),           // extra
        nameBytes,
        data,
      ]);
      const central = concat([
        u32(0x02014b50),
        u16(20), u16(20),
        u16(0x0800),
        u16(0),
        u16(0), u16(0),
        u32(crc),
        u32(size),
        u32(size),
        u16(nameBytes.length),
        u16(0), u16(0),
        u16(0), u16(0),
        u32(0),
        u32(offset),
        nameBytes,
      ]);
      locals.push(local);
      centrals.push(central);
      offset += local.length;
    }

    const centralBlob = concat(centrals);
    const end = concat([
      u32(0x06054b50),
      u16(0), u16(0),
      u16(list.length),
      u16(list.length),
      u32(centralBlob.length),
      u32(offset),
      u16(0),
    ]);

    const zipBytes = concat(locals.concat([centralBlob, end]));
    return new Blob([zipBytes], { type: 'application/zip' });
  }

  // 只读取本工作台写出的根目录 plan.json。分段读目录和方案，图片、HTML、清单均不解压、不执行。
  async function readPlan(file) {
    const check = ok => {
      if (!ok) throw new Error('交付包不完整或格式不支持。请使用间序导出的原包，或单独导入 plan.json。');
    };
    const read = async (start, length) => {
      check(start >= 0 && start + length <= file.size);
      const bytes = await file.slice(start, start + length).arrayBuffer();
      check(bytes.byteLength === length);
      const view = new DataView(bytes);
      return {
        u16: p => view.getUint16(p, true),
        u32: p => view.getUint32(p, true),
        name: (p, n) => new TextDecoder().decode(new Uint8Array(bytes, p, n))
      };
    };
    // build 输出单卷、无注释、无数据描述符的 ZIP。限制目录体积和方案大小，不按图片体积占用内存。
    const end = await read(file.size - 22, 22);
    check(end.u32(0) === 0x06054b50 && end.u32(4) === 0 && end.u16(20) === 0);
    const count = end.u16(10), size = end.u32(12), offset = end.u32(16);
    check(count > 0 && count <= 512 && count === end.u16(8) && size <= 128 * 1024 && offset + size === file.size - 22);
    const dir = await read(offset, size);
    let pos = 0, plan;
    for (let i = 0; i < count; i++) {
      check(pos + 46 <= size && dir.u32(pos) === 0x02014b50);
      const length = dir.u16(pos + 28);
      const next = pos + 46 + length + dir.u16(pos + 30) + dir.u16(pos + 32);
      check(next <= size);
      if (length === 9 && dir.name(pos + 46, length) === 'plan.json') {
        const n = dir.u32(pos + 24);
        check(!plan && n > 0 && n <= 40 * 1024 * 1024 && dir.u32(pos + 20) === n);
        check(dir.u16(pos + 8) === 0x0800 && dir.u16(pos + 10) === 0 && dir.u16(pos + 34) === 0);
        plan = {n, crc: dir.u32(pos + 16), start: dir.u32(pos + 42)};
      }
      pos = next;
    }
    check(pos === size);
    if (!plan) throw new Error('没有找到 plan.json。请选择单个设计交付包，或导入可编辑的 JSON。');
    const {n, crc, start} = plan;
    check(start + 39 + n <= offset);
    const header = await read(start, 39);
    check(header.u32(0) === 0x04034b50 && header.u16(6) === 0x0800 && header.u16(8) === 0);
    check(header.u32(14) === crc && header.u32(18) === n && header.u32(22) === n);
    check(header.u16(26) === 9 && header.u16(28) === 0 && header.name(30, 9) === 'plan.json');
    const data = new Uint8Array(await file.slice(start + 39, start + 39 + n).arrayBuffer());
    if (data.length !== n || crc32(data) !== crc) throw new Error('交付包中的方案未通过完整性检查，请重新导出。');
    return new TextDecoder('utf-8', {fatal: true}).decode(data);
  }

  global.ZipStore = { build, crc32, readPlan };
})(typeof window !== 'undefined' ? window : globalThis);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = globalThis.ZipStore;
}
