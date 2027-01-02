// La evidencia que se envía: huellas digitales de cada archivo y cifrado antes de salir del teléfono.
type Bytes = Uint8Array<ArrayBuffer>;

export async function sha256(data: string | Blob | Bytes): Promise<string> {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? await data.arrayBuffer() : data;
  const h = await crypto.subtle.digest('SHA-256', buf); return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lo que se usa de JSZip. */
interface Zip { files: Record<string, { dir: boolean; async(tipo: 'uint8array'): Promise<Bytes> }>; file(nombre: string, texto: string): unknown }
/** Agrega SHA256SUMS.txt con el hash de cada archivo y devuelve el hash de esa lista. */
export async function manifestFor(zip: Zip): Promise<string> {
  const lines: string[] = [];
  for (const name of Object.keys(zip.files).sort()) { const f = zip.files[name]; if (f.dir) continue; lines.push(`${await sha256(await f.async('uint8array'))}  ${name}`); }
  zip.file('SHA256SUMS.txt', lines.join('\n') + '\n');
  return sha256(lines.join('\n'));
}

/** Cifra con AES-256-GCM. Formato V3P1: marca (4 bytes) + vector inicial (12) + datos cifrados con su sello (16). */
export async function cifrar(plano: Bytes, clave: Bytes): Promise<Blob> {
  const magic = new TextEncoder().encode('V3P1'), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', clave, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: magic }, key, plano));
  return new Blob([magic, iv, ct], { type: 'application/octet-stream' });
}
