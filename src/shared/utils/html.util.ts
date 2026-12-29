/**
 * Indica si un HTML generado por Quill no tiene contenido visible
 * (p. ej. `<p><br></p>`, espacios o `&nbsp;`). Se considera con contenido
 * si incluye imágenes o tablas aunque no tenga texto.
 *
 * Debe mantenerse en sync con el util homónimo del frontend
 * (`plan_anual_auditoria_mf/src/app/shared/utils/html.util.ts`).
 */
export function esHtmlVacio(html: string | null | undefined): boolean {
  if (!html) return true;
  if (/<(img|table|iframe)\b/i.test(html)) return false;
  const texto = html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .trim();
  return texto.length === 0;
}

/** Las descripciones de Quill siempre inician con una etiqueta de bloque; las anteriores son texto plano. */
const INICIO_HTML = /^\s*<(p|ol|ul|h[1-6]|blockquote|pre|div)\b/i;

export function esHtml(valor: string | null | undefined): boolean {
  return !!valor && INICIO_HTML.test(valor);
}

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Convierte texto plano en párrafos HTML, conservando sus saltos de línea.
 *
 * Debe mantenerse en sync con el util homónimo del frontend
 * (`plan_anual_auditoria_mf/src/app/shared/utils/html.util.ts`).
 */
export function textoPlanoAHtml(texto: string | null | undefined): string {
  const limpio = (texto ?? '').trim();
  if (!limpio) return '';
  return limpio
    .split(/\r?\n/)
    .map((linea) =>
      linea.trim() ? `<p>${escaparHtml(linea)}</p>` : '<p><br></p>',
    )
    .join('');
}

/** Formato en línea que se conserva, siempre sin atributos. */
const ETIQUETAS_EN_LINEA = /^(strong|b|em|i|u|s|sub|sup)$/i;

/** Etiquetas en línea que se retiran dejando su texto, sin agregar espacio. */
const ENVOLTORIOS_EN_LINEA = /^(span|a)$/i;

/** Etiqueta HTML completa; admite `>` dentro de atributos entre comillas. */
const ETIQUETA_HTML = /<(\/?)([a-z][a-z0-9]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;

/** Deja el HTML en una sola línea, solo con formato en línea sin atributos. */
function limpiarEnLinea(html: string): string {
  return (
    html
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(ETIQUETA_HTML, (_etiqueta, cierre: string, nombre: string) => {
        if (ETIQUETAS_EN_LINEA.test(nombre)) {
          return `<${cierre}${nombre.toLowerCase()}>`;
        }
        return ENVOLTORIOS_EN_LINEA.test(nombre) ? '' : ' ';
      })
      // Cualquier `<` que no sea una etiqueta permitida se trata como texto
      .replace(/<(?!\/?(?:strong|b|em|i|u|s|sub|sup)>)/g, '&lt;')
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,;:!?])/g, '$1')
      .trim()
  );
}

/**
 * Convierte el HTML de Quill (o texto plano) en un fragmento de una sola línea,
 * para insertarlo como continuación de un párrafo (punto seguido).
 * Quita los bloques (párrafos, listas, títulos, saltos) y conserva el formato
 * en línea sin atributos (estilos, eventos, enlaces), porque el renderizador
 * inserta el resultado sin escapar. Agrega punto final si el texto no termina en un signo de cierre.
 */
export function htmlEnLinea(valor: string | null | undefined): string {
  if (esHtmlVacio(valor)) return '';
  const html = esHtml(valor) ? valor! : escaparHtml(valor!);
  const enLinea = limpiarEnLinea(html);

  const textoVisible = enLinea
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .trim();
  return /[.!?…]$/.test(textoVisible) ? enLinea : `${enLinea}.`;
}

export interface BloqueHtml {
  tipo: 'parrafo' | 'lista';
  html: string;
}

const LISTA_HTML = /<(ol|ul)\b[^>]*>([\s\S]*?)<\/\1>/gi;
const ITEM_LISTA = /<li\b([^>]*)>([\s\S]*?)<\/li>/gi;
const LIMITE_PARRAFO = /<\/?(?:p|div|h[1-6]|blockquote|pre)\b[^>]*>/i;

/** Punto o coma final, aunque quede antes de etiquetas de cierre. Respeta los puntos suspensivos. */
const PUNTUACION_FINAL = /(?<!\.)[.,]((?:\s|&nbsp;|<\/[a-z]+>)*)$/i;

/** Quill guarda viñetas y numeración en un mismo `<ol>`; el tipo de cada ítem está en `data-list`. */
function normalizarLista(etiqueta: string, contenido: string): string {
  let html = '';
  let abierta = '';
  for (const [, atributos, texto] of contenido.matchAll(ITEM_LISTA)) {
    if (esHtmlVacio(texto)) continue;
    const tipo = /data-list=["']?bullet/i.test(atributos)
      ? 'ul'
      : etiqueta.toLowerCase();
    if (tipo !== abierta) {
      html += `${abierta && `</${abierta}>`}<${tipo}>`;
      abierta = tipo;
    }
    html += `<li>${limpiarEnLinea(texto)}</li>`;
  }
  return abierta ? `${html}</${abierta}>` : '';
}

/**
 * Separa el HTML de Quill (o texto plano) en párrafos y listas, para insertarlo dentro
 * de una frase conservando los puntos aparte. Descarta los bloques vacíos y quita la
 * puntuación final del último párrafo, porque la frase de la plantilla continúa después.
 * Aplica la misma limpieza que `htmlEnLinea`.
 */
export function htmlABloques(valor: string | null | undefined): BloqueHtml[] {
  if (esHtmlVacio(valor)) return [];
  const html = esHtml(valor) ? valor! : textoPlanoAHtml(valor);
  const bloques: BloqueHtml[] = [];

  const agregarParrafos = (fragmento: string) => {
    for (const parte of fragmento.split(LIMITE_PARRAFO)) {
      if (esHtmlVacio(parte)) continue;
      bloques.push({ tipo: 'parrafo', html: limpiarEnLinea(parte) });
    }
  };

  let posicion = 0;
  for (const lista of html.matchAll(LISTA_HTML)) {
    agregarParrafos(html.slice(posicion, lista.index));
    posicion = lista.index! + lista[0].length;

    const htmlLista = normalizarLista(lista[1], lista[2]);
    if (!htmlLista) continue;
    const anterior = bloques[bloques.length - 1];
    if (anterior?.tipo === 'lista') anterior.html += htmlLista;
    else bloques.push({ tipo: 'lista', html: htmlLista });
  }
  agregarParrafos(html.slice(posicion));

  const ultimo = bloques[bloques.length - 1];
  if (ultimo?.tipo === 'parrafo') {
    ultimo.html = ultimo.html.replace(PUNTUACION_FINAL, '$1').trim();
  }
  return bloques;
}
