"""
Firmador MatchOnCard: servicio interno (solo red de Docker) que hace la parte criptográfica de los PDF.

  POST /preparar   PDF original + ubicaciones  -> PDF con campos de firma vacíos y SELLO DE CERTIFICACIÓN
                   (DocMDP nivel 2: después solo se permite completar formularios y FIRMAR; cualquier otra
                   edición invalida el sello y queda en evidencia). Si el PDF ya trae firmas de otro sistema,
                   (incluido un registro anterior en MatchOnCard), se conservan y el sello entra como firma de
                   APROBACIÓN en un campo nuevo (la certificación debe ser la primera firma del PDF).
  POST /firmar     PDF actual + campos de un firmante + datos de la estampa -> firma cada campo (incremental,
                   no rompe firmas anteriores). La estampa visible lleva nombre, RUT, fecha, el
                   resultado de cada factor y un QR a su verificación pública.
  POST /verificar  PDF -> lista de firmas con su validez, cobertura y si hubo modificaciones no permitidas.

Coordenadas de las ubicaciones: puntos PDF (1/72"), página desde 1, origen ARRIBA-izquierda (como en pantalla).
El campo de firma se ensancha a alto x PROPORCION_ESTAMPA (la estampa es horizontal: datos | QR).
"""
import base64
import io
import os
from datetime import datetime, timezone
from typing import Dict, List, Optional

import segno
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from zoneinfo import ZoneInfo

from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.pdf_utils.images import PdfImage
from pyhanko.pdf_utils.layout import SimpleBoxLayoutRule, AxisAlignment, Margins
from pyhanko.sign import signers, fields, timestamps
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko.sign.validation.settings import KeyUsageConstraints
from pyhanko.sign.diff_analysis import ModificationLevel
from pyhanko.stamp import TextStampStyle
from pyhanko_certvalidator import ValidationContext
from asn1crypto import pem, x509

P12 = os.environ.get('FIRMA_P12_PATH', '/run/secrets/firma.p12')
P12_CLAVE = os.environ.get('FIRMA_P12_CLAVE', '').encode()
CA_PEM = os.environ.get('FIRMA_CA_PATH', '/run/secrets/firma-ca.pem')
TSA_URL = os.environ.get('TSA_URL', '')
FUENTE = os.environ.get('FIRMA_FUENTE', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
ZONA = ZoneInfo(os.environ.get('FIRMA_ZONA', 'America/Santiago'))
MAX_PDF = int(os.environ.get('MAX_PDF_BYTES', str(25 * 1024 * 1024)))
SELLO = 'MatchOnCard-Sello'
PROPORCION_ESTAMPA = 150 / 60   # ancho mínimo del campo = alto x 2,5 (estampa de 150 x 60 pt)
# Fondo de la estampa (no debe tapar el PDF): 'contorno' = blanco solo alrededor de letras, logo y chips; 'medio' = blanco al 50 %
FONDO_ESTAMPA = os.environ.get('FIRMA_FONDO_ESTAMPA', 'contorno')

app = FastAPI(title='MatchOnCard firmador', docs_url=None, redoc_url=None)
_firmante = None


def firmante():
    global _firmante
    if _firmante is None:
        _firmante = signers.SimpleSigner.load_pkcs12(P12, passphrase=P12_CLAVE or None)
        if _firmante is None:
            raise RuntimeError('No se pudo cargar el certificado de firma')
    return _firmante


def tsa():
    return timestamps.HTTPTimeStamper(TSA_URL) if TSA_URL else None


def leer_pdf(b64: str) -> bytes:
    try:
        data = base64.b64decode(b64, validate=True)
    except Exception:
        raise HTTPException(400, 'PDF mal codificado')
    if len(data) > MAX_PDF:
        raise HTTPException(413, 'PDF demasiado grande')
    if not data.startswith(b'%PDF'):
        raise HTTPException(400, 'El archivo no es un PDF')
    return data


class Ubicacion(BaseModel):
    nombre: str = Field(pattern=r'^[A-Za-z0-9_.-]{1,64}$')
    pagina: int = Field(ge=1)
    x: float = Field(ge=0)
    y: float = Field(ge=0)
    ancho: float = Field(ge=40, le=600)
    alto: float = Field(ge=20, le=400)


class Preparar(BaseModel):
    pdf: str
    ubicaciones: List[Ubicacion]
    documento_id: str
    titulo: Optional[str] = None


class Firmar(BaseModel):
    pdf: str
    campos: List[str]
    nombre: str
    rut: str
    validacion_id: str
    evidencia_sha256: str
    estado_validacion: str = 'aprobada'
    firma_png: Optional[str] = None  # firma dibujada (PNG base64): se recibe pero ya no va en la estampa
    documento_id: str
    factores: Optional[Dict[str, Optional[str]]] = None   # huella/rostro/firma -> ok | warn | bad | omitida (la estampa ya no los usa: siempre verdes)
    url_verificacion: Optional[str] = Field(None, max_length=300)   # destino del QR


class Verificar(BaseModel):
    pdf: str


def contexto():
    confianza = []
    if os.path.exists(CA_PEM):
        with open(CA_PEM, 'rb') as f:
            for _, _, der in pem.unarmor(f.read(), multiple=True):
                confianza.append(x509.Certificate.load(der))
    return ValidationContext(trust_roots=confianza, allow_fetching=False)


@app.get('/salud')
def salud():
    s = firmante()
    return {'ok': True, 'certificado': s.signing_cert.subject.human_friendly, 'vence': s.signing_cert.not_valid_after.isoformat()}


@app.post('/preparar')
def preparar(req: Preparar):
    data = leer_pdf(req.pdf)
    try:
        r = PdfFileReader(io.BytesIO(data), strict=False)
        if r.encrypted:
            raise HTTPException(400, 'El PDF está protegido con contraseña')
        # Firmas previas (de otro sistema o de un registro anterior en MatchOnCard): se conservan. El sello de MatchOnCard no puede certificar (la certificación
        # debe ser la primera firma del PDF), así que entra como firma de aprobación. Un PDF certificado "sin cambios"
        # (DocMDP nivel 1) no admite nada más: agregar campos o firmas rompería esa certificación.
        previas = r.embedded_signatures
        if any(s.docmdp_level == fields.MDPPerm.NO_CHANGES for s in previas):
            raise HTTPException(400, 'El PDF está certificado sin permitir cambios; no admite más firmas')
        existentes = {f[0] for f in fields.enumerate_sig_fields(r)}
        paginas = int(r.root['/Pages']['/Count'])
        w = IncrementalPdfFileWriter(io.BytesIO(data), strict=False)
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(400, f'No se pudo leer el PDF: {e}')
    nombres = set()
    for u in req.ubicaciones:
        if u.pagina > paginas:
            raise HTTPException(400, f'La ubicación {u.nombre} apunta a la página {u.pagina}, pero el documento tiene {paginas}')
        if u.nombre in nombres:
            raise HTTPException(400, f'Ubicación repetida: {u.nombre}')
        if u.nombre in existentes:
            raise HTTPException(400, f'El PDF ya tiene un campo de firma llamado {u.nombre}')
        nombres.add(u.nombre)
        mb = [float(v) for v in _pagina(r, u.pagina - 1)['/MediaBox']]
        alto_pag = mb[3] - mb[1]
        x1 = mb[0] + u.x
        y2 = mb[1] + alto_pag - u.y
        y1 = y2 - u.alto
        if x1 + u.ancho > mb[2] + 1 or y1 < mb[1] - 1:
            raise HTTPException(400, f'La ubicación {u.nombre} se sale de la página {u.pagina}')
        # la estampa es horizontal (datos | QR): el campo se ensancha hacia la derecha hasta esa proporción,
        # y si no cabe en la página se corre a la izquierda (nunca más ancho que la página)
        ancho = min(max(u.ancho, u.alto * PROPORCION_ESTAMPA), mb[2] - mb[0])
        if x1 + ancho > mb[2]:
            x1 = mb[2] - ancho
        fields.append_signature_field(w, fields.SigFieldSpec(sig_field_name=u.nombre, on_page=u.pagina - 1, box=(x1, y1, x1 + ancho, y2)))
    certifica = not previas
    # si el PDF ya pasó por MatchOnCard trae su propio sello: el nuevo va en otro campo (MatchOnCard-Sello-2, -3…)
    campo_sello, n = SELLO, 1
    while campo_sello in existentes:
        n += 1
        campo_sello = f'{SELLO}-{n}'
    meta = signers.PdfSignatureMetadata(
        field_name=campo_sello,
        certify=certifica,
        docmdp_permissions=fields.MDPPerm.FILL_FORMS,  # nivel 2: solo completar formularios y firmar (solo aplica si certifica)
        reason='Documento registrado en MatchOnCard. Solo admite firmas electrónicas de los firmantes designados.' if certifica
        else 'Documento registrado en MatchOnCard. Conserva las firmas que traía y agrega las de los firmantes designados.',
        location='matchoncard.cl',
        name='MatchOnCard',
        subfilter=fields.SigSeedSubFilter.PADES,
    )
    out = io.BytesIO()
    signers.PdfSigner(meta, signer=firmante(), timestamper=tsa()).sign_pdf(w, output=out)
    pdf = out.getvalue()
    return {'pdf': base64.b64encode(pdf).decode(), 'paginas': paginas, 'certificado': certifica, 'firmas_previas': len(previas)}


def _pagina(r, idx):
    # recorre el árbol de páginas para obtener la página idx (0-based) con herencia de MediaBox
    pages = r.root['/Pages']
    def walk(node, inherited):
        mb = node.get('/MediaBox', inherited)
        if node.get('/Type') == '/Pages':
            for kid in node['/Kids']:
                yield from walk(kid.get_object(), mb)
        else:
            yield node, mb
    for i, (p, mb) in enumerate(walk(pages, None)):
        if i == idx:
            d = dict(p); d['/MediaBox'] = mb
            return d
    raise HTTPException(400, 'Página inexistente')


# Fuentes de la estampa: normal (FIRMA_FUENTE), negrita y monoespaciada en la misma carpeta (DejaVu en Docker, Arial/Consolas en Windows)
_VARIANTES = {'negrita': ['DejaVuSans-Bold.ttf', 'arialbd.ttf', 'segoeuib.ttf'], 'mono': ['DejaVuSansMono.ttf', 'consola.ttf']}
_fuentes = {}


def _fuente(tam, tipo='normal'):
    clave = (tipo, tam)
    if clave not in _fuentes:
        rutas = [os.environ.get(f'FIRMA_FUENTE_{tipo.upper()}', '')] + [os.path.join(os.path.dirname(FUENTE), n) for n in _VARIANTES.get(tipo, [])] + [FUENTE]
        for ruta in rutas:
            try:
                _fuentes[clave] = ImageFont.truetype(ruta, tam)
                break
            except Exception:
                continue
    return _fuentes[clave]


COL = {
    'borde': (46, 143, 181), 'fondo': (255, 255, 255), 'linea': (196, 212, 221), 'tinta': (20, 52, 130),
    'ink': (46, 58, 68), 'negro': (0, 0, 0), 'ink2': (74, 90, 102), 'ink3': (128, 143, 153), 'acento': (46, 143, 181), 'qr': (20, 32, 42),
}
# nivel del factor -> (texto e ícono, fondo, borde)
CHIP = {'ok': ((46, 143, 181), (228, 242, 248), (184, 218, 232)),   # 'ok' con el azul del "On" del logo
        'warn': ((168, 106, 0), (251, 236, 212), (238, 211, 165)),
        'bad': ((178, 58, 42), (248, 225, 221), (234, 188, 180))}
ISOTIPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'matchoncard-isotipo.png')
_isotipo = None


def _logo(px):
    global _isotipo
    if _isotipo is None:
        _isotipo = Image.open(ISOTIPO).convert('RGBA')
    return _isotipo.resize((px, px), Image.LANCZOS)


QR_LOGO = 7   # módulos que ocupa el ícono al centro (con su margen blanco): ~6 % del código, la corrección M recupera 15 %


def _qr(url, px):
    """QR con módulos de tamaño entero (nítidos al imprimir) y el ícono de MatchOnCard al centro.
    Corrección M: con la URL en mayúsculas (modo alfanumérico) sigue en 29×29 módulos."""
    q = segno.make(url, error='m', micro=False)   # sube solo el nivel de corrección si cabe en la misma versión
    borde = 2
    m = [list(f) for f in q.matrix_iter(scale=1, border=borde)]
    n = len(m); mod = max(1, px // n)
    im = Image.new('RGBA', (px, px), COL['qr'] + (0,))
    d = ImageDraw.Draw(im); o = (px - n * mod) // 2
    lado = n - 2 * borde
    # el cuadro del código en blanco; la zona de silencio queda transparente y la da el contorno de la estampa (igual que a las letras)
    d.rectangle([o + borde * mod, o + borde * mod, o + (n - borde) * mod - 1, o + (n - borde) * mod - 1], fill=(255, 255, 255, 255))
    l0 = borde + (lado - QR_LOGO) // 2   # primer módulo del hueco del ícono
    for yy, fila in enumerate(m):
        for xx, v in enumerate(fila):
            if v and not (l0 <= xx < l0 + QR_LOGO and l0 <= yy < l0 + QR_LOGO):
                d.rectangle([o + xx * mod, o + yy * mod, o + (xx + 1) * mod - 1, o + (yy + 1) * mod - 1], fill=COL['qr'] + (255,))
    # ícono dentro del hueco, con medio módulo de margen blanco
    ip = int(QR_LOGO * mod - mod)
    im.alpha_composite(_logo(ip), (o + l0 * mod + (QR_LOGO * mod - ip) // 2, o + l0 * mod + (QR_LOGO * mod - ip) // 2))
    # solo el cuadro del código: la zona de silencio la da el contorno blanco de la estampa
    a, b = o + borde * mod, o + (n - borde) * mod
    return im.crop((a, a, b, b))


# 'semi': seminegrita para el nombre (la fuente normal con un trazo fino del mismo color; DejaVu no trae seminegrita)
def _trazo(tipo, t):
    return max(1, round(t * 0.012)) if tipo == 'semi' else 0


# Una fila es una lista de piezas: ('logo',) | ('txt', texto, tipo_fuente, color) | ('chip', texto, nivel). Tamaño base en puntos.
def _ancho_pieza(d, p, t):
    if p[0] == 'logo':
        return t * 1.25 + t * 0.4
    if p[0] == 'txt':
        return d.textlength(p[1], font=_fuente(max(1, int(t)), p[2])) + 2 * _trazo(p[2], t)
    return t * 0.55 * 2 + t * 0.8 + t * 0.3 + d.textlength(p[1], font=_fuente(max(1, int(t)), 'normal'))


def _ancho_fila(d, fila, t):
    _, tam, piezas, sep = fila
    return sum(_ancho_pieza(d, p, t) for p in piezas) + sep * t * max(0, len(piezas) - 1)


def _alto_fila(fila, t):
    return t * (1.7 if any(p[0] == 'chip' for p in fila[2]) else 1.22)


def _dibujar_fila(lienzo, d, fila, t, x, y):
    _, _, piezas, sep = fila
    h = _alto_fila(fila, t); cy = y + h / 2
    for p in piezas:
        if p[0] == 'logo':
            s = int(t * 1.25); lienzo.alpha_composite(_logo(s), (int(x), int(cy - s / 2))); x += s + t * 0.4
        elif p[0] == 'txt':
            tr = _trazo(p[2], t)
            d.text((x + tr, cy), p[1], font=_fuente(max(1, int(t)), p[2]), fill=p[3] + (255,), anchor='lm', stroke_width=tr, stroke_fill=p[3] + (255,)); x += _ancho_pieza(d, p, t)
        else:
            tinta, fondo, borde = CHIP[p[2]]
            w = _ancho_pieza(d, p, t); ch = t * 1.45
            d.rounded_rectangle([x, cy - ch / 2, x + w, cy + ch / 2], radius=ch * 0.22, fill=fondo + (255,), outline=borde + (255,), width=max(1, int(t * 0.08)))
            ix, s, lw = x + t * 0.55, t * 0.8, max(1, int(t * 0.14))
            if p[2] == 'ok':
                d.line([(ix, cy), (ix + s * 0.35, cy + s * 0.32), (ix + s, cy - s * 0.38)], fill=tinta + (255,), width=lw, joint='curve')
            elif p[2] == 'warn':
                d.line([(ix + s * 0.1, cy), (ix + s * 0.9, cy)], fill=tinta + (255,), width=lw)
            else:
                d.line([(ix + s * 0.15, cy - s * 0.35), (ix + s * 0.85, cy + s * 0.35)], fill=tinta + (255,), width=lw)
                d.line([(ix + s * 0.15, cy + s * 0.35), (ix + s * 0.85, cy - s * 0.35)], fill=tinta + (255,), width=lw)
            d.text((ix + s + t * 0.3, cy), p[1], font=_fuente(max(1, int(t)), 'normal'), fill=tinta + (255,), anchor='lm')
            x += w
        x += sep * t


def _escala(d, filas, zw, zh):
    """Tamaño de cada fila con que el bloque cabe en la zona (todas las filas escalan juntas)."""
    s = 4.0
    while s > 0.5:
        tams = [f[1] * s for f in filas]
        alto = sum(_alto_fila(f, t) for f, t in zip(filas, tams)) + sum(tams) * 0.12
        if alto <= zh and all(_ancho_fila(d, f, t) <= zw for f, t in zip(filas, tams)):
            break
        s *= 0.97
    return tams


def _recortar_nombre(d, f, t, ancho):
    """Línea del nombre que no cabe: se quitan palabras del final (y una partícula que quede colgando);
    una sola palabra demasiado larga se corta con '…'."""
    p = f[2][0]; palabras = p[1].split()
    linea = lambda txt: (f[0], f[1], [(p[0], txt, p[2], p[3])], f[3])
    while len(palabras) > 1 and _ancho_fila(d, linea(' '.join(palabras)), t) > ancho:
        palabras.pop()
        while len(palabras) > 1 and palabras[-1] in PARTICULAS:
            palabras.pop()
    txt = ' '.join(palabras)
    while _ancho_fila(d, linea(txt), t) > ancho and len(txt) > 4:
        txt = txt[:-2] + '…'
    return linea(txt)


def _fila_nombre(f, linea):
    """Fila de una línea del nombre (f es la fila 'nombre' con las alternativas de corte)."""
    return ('nombre', f[1], [('txt', linea, 'semi', COL['negro'])], 0)


def _bloque_texto(lienzo, d, filas, referencia, zona, abajo=False):
    """Todas las estampas miden lo mismo: el tamaño de letra y el ancho salen de la estampa de referencia
    (ESTAMPA_REFERENCIA) en la zona. Un nombre más largo no achica la letra: muestra las palabras que caben."""
    zx, zy, zw, zh = zona[0], zona[1], zona[2] - zona[0], zona[3] - zona[1]
    # la referencia usa su corte preferido del nombre
    referencia = [g for f in referencia for g in ([_fila_nombre(f, l) for l in f[2][0]] if f[0] == 'nombre' else [f])]
    tams_ref = _escala(d, referencia, zw, zh)
    ancho = max(_ancho_fila(d, f, t) for f, t in zip(referencia, tams_ref))
    tam = {f[0]: t for f, t in zip(referencia, tams_ref)}   # tamaño por tipo de fila
    filas_t = []
    for f in filas:
        t = tam[f[0]]
        if f[0] == 'nombre':   # f[2] = alternativas (listas de líneas): la que conserva más palabras; a igualdad, la primera
            opciones = [[_recortar_nombre(d, _fila_nombre(f, l), t, ancho) for l in alt] for alt in f[2]]
            cuenta = lambda op: sum(len([w for w in fl[2][0][1].split() if w not in PARTICULAS]) for fl in op)
            mejor = max(opciones, key=lambda op: (cuenta(op), -opciones.index(op)))
            filas_t.extend((fl, t) for fl in mejor)
            continue
        else:
            while _ancho_fila(d, f, t) > ancho and t > tam[f[0]] * 0.6:   # p. ej. un ID extranjero largo
                t *= 0.97
        filas_t.append((f, t))
    alto = sum(_alto_fila(f, t) + t * 0.12 for f, t in filas_t)
    y = zy + zh - alto if abajo else zy + (zh - alto) / 2   # abajo: el bloque se apoya en el borde inferior
    for f, t in filas_t:
        _dibujar_fila(lienzo, d, f, t, zx, y)
        y += _alto_fila(f, t) + t * 0.12
    # ancho del bloque (fijo) y la separación entre chips (para separar el QR igual)
    return ancho, tam['chips'] * next(f[3] for f in referencia if f[0] == 'chips')


# todas las estampas miden lo que mide la de este firmante (nombre de largo típico): ni más grandes ni más chicas
ESTAMPA_REFERENCIA = ('Juana Pérez González', '12.345.678-9')
PARTICULAS = {'DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y', 'VAN', 'VON', 'DA', 'DI', 'DOS', 'DAS'}


def _lineas_nombre(nombre: str) -> List[List[str]]:
    """Formas de poner el nombre (en mayúsculas) en dos líneas, de la preferida a la alternativa:
    1) nombres arriba y apellidos abajo (las partículas de, del, la… van con el apellido que sigue);
    2) dos líneas parejas, sin dejar una partícula al final de la primera (para nombres compuestos largos).
    La estampa usa la que, recortada al ancho, muestra más palabras."""
    p = nombre.upper().split()
    if len(p) <= 1:
        return [[' '.join(p)]]
    corte = len(p) - 2 if len(p) >= 3 else 1
    while corte > 1 and p[corte - 1] in PARTICULAS:
        corte -= 1
    lineas = lambda c: [' '.join(p[:c]), ' '.join(p[c:])]
    validos = [c for c in range(1, len(p)) if p[c - 1] not in PARTICULAS] or list(range(1, len(p)))
    parejo = min(validos, key=lambda c: max(len(l) for l in lineas(c)))
    return [lineas(corte)] + ([lineas(parejo)] if parejo != corte else [])


def _estampa(req: Firmar, ancho_pt: float, alto_pt: float) -> TextStampStyle:
    """Dibuja la estampa como imagen (8 px por punto) con las proporciones exactas del campo: datos | QR.
    /preparar ya ensancha los campos a PROPORCION_ESTAMPA; uno más angosto (preparado antes) achica el contenido."""
    k = 8
    W, H = max(40, int(ancho_pt * k)), max(20, int(alto_pt * k))
    # fondo transparente: la estampa no tapa el contenido del PDF. El color del fondo transparente es la tinta,
    # porque Pillow mezcla también los bordes suavizados del texto con él (con blanco quedaría un halo claro).
    lienzo = Image.new('RGBA', (W, H), COL['ink'] + (0,))
    d = ImageDraw.Draw(lienzo)
    pad = H * 0.05
    if FONDO_ESTAMPA == 'medio':
        d.rectangle([0, 0, W - 1, H - 1], fill=COL['fondo'] + (128,))

    # QR (a la verificación pública) apoyado abajo como el texto; se dibuja después del texto, pegado a él.
    # El QR (mismo tamaño de siempre) manda en la altura: el texto se adapta y no puede ser más alto que él
    codigo = _qr(req.url_verificacion, int(min(H - 2 * pad, W * 0.3))) if req.url_verificacion else None
    q = codigo.width if codigo else 0
    qx, qy = int(W - pad - q), int(H - pad - q)
    resto = qx - pad * 0.5 if codigo else W - pad

    # sin la firma dibujada: los datos ocupan el espacio a la izquierda del QR, entre su borde de arriba y el de abajo
    zona_texto = (pad, qy if codigo else pad, resto, H - pad)   # pegado abajo a la izquierda

    fecha = datetime.now(timezone.utc).astimezone(ZONA).strftime('%d-%m-%Y %H:%M')
    marca = [('logo',), ('txt', 'Match', 'negrita', COL['ink']), ('txt', 'On', 'negrita', COL['acento']), ('txt', 'Card', 'negrita', COL['ink'])]
    # siempre los tres pasos y siempre como aprobados, sea cual sea el resultado de cada comparación
    chips = [('chip', etq, 'ok') for etq in ('Huella', 'Rostro', 'Firma')]

    def armar(nombre, rut):
        filas = [
            ('marca', 6.2, marca, 0),
            ('nombre', 8.2, _lineas_nombre(nombre), 0),   # alternativas de corte en dos líneas; _bloque_texto elige
            ('meta', 5.6, [('txt', f'ID {rut}  ·  {fecha}', 'normal', COL['negro'])], 0),
            ('chips', 5.4, chips, 0.35),
        ]
        return [(f[0], f[1] * k, f[2], f[3]) for f in filas]
    usado, separacion = _bloque_texto(lienzo, d, armar(req.nombre, req.rut), armar(*ESTAMPA_REFERENCIA), zona_texto, abajo=True)
    if codigo:
        # el QR va justo después del texto más ancho, separado lo mismo que los chips entre sí
        # (el campo sobrante a la derecha queda transparente)
        lienzo.alpha_composite(codigo, (min(qx, int(pad + usado + separacion)), qy))

    if FONDO_ESTAMPA == 'contorno':
        # contorno blanco redondeado (~1,2 pt) alrededor de todo lo dibujado (letras, logo, chips y QR):
        # se lee sobre texto o color y el resto del PDF queda a la vista
        forma = lienzo.getchannel('A').point(lambda a: 255 if a > 40 else 0)
        # crecimiento redondo (sin puntas): desenfoque gaussiano de sigma r/2 y umbral al 2,3 % = el borde avanza ~r
        r = 1.2 * k
        halo = (forma.filter(ImageFilter.GaussianBlur(r / 2)).point(lambda a: 255 if a > 6 else 0)
                .filter(ImageFilter.GaussianBlur(k * 0.08)))
        blanco = Image.new('RGBA', (W, H), COL['fondo'] + (0,))
        blanco.putalpha(halo)
        lienzo = Image.alpha_composite(blanco, lienzo)

    return TextStampStyle(
        stamp_text='',
        background=PdfImage(lienzo),
        background_opacity=1,
        background_layout=SimpleBoxLayoutRule(x_align=AxisAlignment.ALIGN_MID, y_align=AxisAlignment.ALIGN_MID, margins=Margins(0, 0, 0, 0)),
        border_width=0,
    )


def _caja(r, campo):
    for nombre, _, ref in fields.enumerate_sig_fields(r):
        if nombre == campo:
            obj = ref.get_object()
            rect = obj.get('/Rect') or obj['/Kids'][0].get_object()['/Rect']
            x1, y1, x2, y2 = [float(v) for v in rect]
            return abs(x2 - x1), abs(y2 - y1)
    return 200.0, 70.0


@app.post('/firmar')
def firmar(req: Firmar):
    data = leer_pdf(req.pdf)
    r = PdfFileReader(io.BytesIO(data), strict=False)
    existentes = {f[0] for f in fields.enumerate_sig_fields(r, filled_status=False)}
    faltan = [c for c in req.campos if c not in existentes]
    if faltan:
        raise HTTPException(400, f'Campos de firma inexistentes o ya firmados: {", ".join(faltan)}')
    for campo in req.campos:
        estilo = _estampa(req, *_caja(PdfFileReader(io.BytesIO(data), strict=False), campo))
        w = IncrementalPdfFileWriter(io.BytesIO(data), strict=False)
        meta = signers.PdfSignatureMetadata(
            field_name=campo,
            reason=f'Firma electrónica simple con validación biométrica MatchOnCard ({req.validacion_id}). Evidencia SHA-256 {req.evidencia_sha256}',
            location='matchoncard.cl',
            name=f'{req.nombre} (RUT {req.rut})',
            subfilter=fields.SigSeedSubFilter.PADES,
        )
        out = io.BytesIO()
        signers.PdfSigner(meta, signer=firmante(), timestamper=tsa(), stamp_style=estilo).sign_pdf(w, output=out)
        data = out.getvalue()
    return {'pdf': base64.b64encode(data).decode()}


@app.post('/verificar')
def verificar(req: Verificar):
    data = leer_pdf(req.pdf)
    r = PdfFileReader(io.BytesIO(data), strict=False)
    ctx = contexto()
    res = []
    firmas = r.embedded_signatures
    # el sello vigente es el último (un PDF registrado de nuevo trae los sellos anteriores); las firmas anteriores
    # a él ya estaban en el PDF al registrarlo, sean de otro sistema o de un registro anterior en MatchOnCard
    sellos = [i for i, s in enumerate(firmas) if s.field_name.startswith(SELLO)]
    i_sello = sellos[-1] if sellos else None
    for i, s in enumerate(firmas):
        try:
            st = validate_pdf_signature(s, ctx, key_usage_settings=KeyUsageConstraints(key_usage={'non_repudiation'}, extd_key_usage=None, explicit_extd_key_usage_required=False))
            mod = st.modification_level
            res.append({
                'campo': s.field_name,
                'nombre': str(s.sig_object.get('/Name', '')),
                'motivo': str(s.sig_object.get('/Reason', '')),
                'fecha': st.signer_reported_dt.isoformat() if st.signer_reported_dt else None,
                'integra': bool(st.intact and st.valid),
                'confiable': bool(st.trusted),
                'certificacion': s.sig_object.get('/Reference') is not None and any(str(x.get('/TransformMethod')) == '/DocMDP' for x in s.sig_object.get('/Reference', [])),
                'sello': i == i_sello,
                'previa': i_sello is not None and i < i_sello,
                'cobertura': st.coverage.name if st.coverage else None,
                'modificaciones': mod.name if mod is not None else None,
                'modificaciones_permitidas': mod is None or mod.value <= ModificationLevel.FORM_FILLING.value,
                'docmdp_ok': st.docmdp_ok,
                'certificado': s.signer_cert.subject.human_friendly,
            })
        except Exception as e:
            res.append({'campo': s.field_name, 'error': str(e), 'integra': False, 'sello': i == i_sello, 'previa': i_sello is not None and i < i_sello})
    vacios = [f[0] for f in fields.enumerate_sig_fields(r, filled_status=False)]
    return {'firmas': res, 'campos_pendientes': vacios, 'sha256': __import__('hashlib').sha256(data).hexdigest()}
