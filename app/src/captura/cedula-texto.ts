// Lectura de la cédula: del texto que entrega el OCR al nombre y el RUN, y si el frente coincide con el reverso.
export interface Frente { surnames: string; names: string; run: string | null; runValid: boolean | null; raw: string }
export interface Mrz { lines: string[]; surnames: string; names: string; run: string | null; raw: string }
export interface Cruce { nameRatio: number; nameMatch: boolean | null; runMatch: boolean | null }

/** Mayúsculas y sin tildes. También quita la virgulilla: Ñ queda como N. */
export const norm = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/** Dígito verificador de un RUN (módulo 11). */
export function runDV(num: string): string {
  let s = 0, m = 2;
  for (let i = num.length - 1; i >= 0; i--) { s += +num.charAt(i) * m; m = m === 7 ? 2 : m + 1; }
  const r = 11 - (s % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
}

const ROTULO = /(NACIONALIDAD|SEXO|FECHA|NACIMIENTO|RUN|DOCUMENTO|EMISION|VENCIMIENTO|FIRMA|NUMERO)/, SOLO_LETRAS = /^[A-ZÑ ]{2,}$/;
export function parseFront(text: string): Frente {
  const lines = norm(text).split('\n').map((l) => l.replace(/[^A-ZÑ0-9 .\-]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const iA = lines.findIndex((l) => /APELLIDO/.test(l)), iN = lines.findIndex((l) => /NOMBRE/.test(l));
  const surnames = iA >= 0 ? lines.slice(iA + 1, iN > iA ? iN : iA + 3).filter((l) => !ROTULO.test(l) && SOLO_LETRAS.test(l)).join(' ') : '';
  const names: string[] = [];
  if (iN >= 0) for (const l of lines.slice(iN + 1)) { if (names.length >= 2 || ROTULO.test(l)) break; if (SOLO_LETRAS.test(l)) names.push(l); }
  const m = norm(text).replace(/\s/g, '').match(/(\d{1,2}\.?\d{3}\.?\d{3})-?([\dK])/);
  const num = m?.[1]?.replace(/\./g, ''), dv = m?.[2];
  return { surnames, names: names.join(' '), run: num ? `${num}-${dv}` : null, runValid: num ? runDV(num) === dv : null, raw: text };
}

/** MRZ: las líneas con «<» de la parte de abajo del reverso. */
export function parseMRZ(text: string): Mrz {
  const lines = norm(text).split('\n').map((l) => l.replace(/\s/g, '').replace(/[«‹]/g, '<')).filter((l) => l.length >= 20 && /</.test(l) && /^[A-Z0-9<]+$/.test(l));
  const nombre = lines.find((l) => /[A-Z]{2,}<<[A-Z]/.test(l) && !/\d{4}/.test(l));
  const [a = '', b = ''] = nombre ? nombre.split('<<') : [], limpio = (s: string) => s.replace(/</g, ' ').trim();
  const rm = lines.join('\n').match(/(\d{7,8})<([\dK])/);
  return { lines, surnames: limpio(a), names: limpio(b), run: rm ? `${rm[1]}-${rm[2]}` : null, raw: text };
}

/** Letras que hay que cambiar para pasar de una palabra a la otra (Levenshtein). */
export function lev(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j++) nueva[j] = Math.min(fila[j]! + 1, nueva[j - 1]! + 1, fila[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    fila = nueva;
  }
  return fila[b.length]!;
}

/**
 * Compara el frente con la MRZ. Los nombres se buscan en todo el texto del frente, porque las etiquetas no siempre
 * se leen bien; si en el frente faltó el nombre y la MRZ calza, se completa con ella.
 */
export function cruzar(f: Frente, m: Mrz): { front: Frente; check: Cruce } {
  const ft = norm(f.raw || '').replace(/[^A-ZÑ ]/g, ' ').split(/\s+/).filter((x) => x.length >= 2), mt = (m.surnames + ' ' + m.names).split(' ').filter(Boolean);
  const found = (t: string) => ft.some((x) => x === t || (t.length >= 4 && lev(x, t) <= 1) || (x.startsWith(t) && t.length >= 3));
  const completar = (frente: string, mrz: string) => (!frente && mrz && mrz.split(' ').every(found) ? mrz : frente);
  const ratio = mt.length ? mt.filter(found).length / mt.length : 0, sinCeros = (r: string) => r.replace(/^0+/, '');
  return {
    front: { ...f, surnames: completar(f.surnames, m.surnames), names: completar(f.names, m.names) },
    check: { nameRatio: +ratio.toFixed(2), nameMatch: mt.length && ft.length ? ratio >= 0.75 : null, runMatch: f.run && m.run ? sinCeros(f.run) === sinCeros(m.run) : null },
  };
}

/** Nombre leído, como se muestra en la hoja de la cédula. */
export function nombreLeido(o: { status?: string; front?: Frente | null; check?: Cruce | null }): string {
  const f = o.front;
  if (!f) return o.status === 'error' ? 'No se pudo leer' : 'Leyendo…';
  const full = [f.names, f.surnames].filter(Boolean).join(' ') || '—';
  if (!o.check) return full + ' · verificando reverso…';
  return full + (o.check.nameMatch ? ' ✓ coincide con el reverso' : o.check.nameMatch === false ? ' · no coincide con el reverso' : '');
}
