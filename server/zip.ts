/** Leitor mínimo de ZIP (sem ZIP64 nem senha), suficiente para os arquivos da CVM. */
import { inflateRawSync } from 'node:zlib';

export function unzip(buf: Buffer, name: (file: string) => boolean): Buffer {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('Arquivo ZIP inválido');
  let at = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const file = buf.toString('latin1', at + 46, at + 46 + nameLen);
    if (name(file)) {
      const local = buf.readUInt32LE(at + 42);
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 0 ? data : inflateRawSync(data, { maxOutputLength: 200 * 1024 * 1024 });
    }
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  throw new Error('Arquivo esperado não está no ZIP');
}
