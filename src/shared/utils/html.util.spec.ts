import {
  esHtml,
  esHtmlVacio,
  htmlEnLinea,
  textoPlanoAHtml,
} from './html.util';

describe('esHtmlVacio', () => {
  it('considera vacíos null, undefined y cadena vacía', () => {
    expect(esHtmlVacio(null)).toBe(true);
    expect(esHtmlVacio(undefined)).toBe(true);
    expect(esHtmlVacio('')).toBe(true);
  });

  it('considera vacío el HTML de Quill sin texto', () => {
    expect(esHtmlVacio('<p><br></p>')).toBe(true);
    expect(esHtmlVacio('<p>&nbsp;</p><p>  </p>')).toBe(true);
  });

  it('detecta contenido de texto', () => {
    expect(esHtmlVacio('<p>Texto</p>')).toBe(false);
  });

  it('detecta imágenes aunque no haya texto', () => {
    expect(esHtmlVacio('<p><img src="x"></p>')).toBe(false);
  });

  it('no considera vacío un enlace de Nuxeo', () => {
    expect(esHtmlVacio('NuxeoEnlace:123')).toBe(false);
  });
});

describe('esHtml', () => {
  it('reconoce el HTML de Quill y no el texto plano', () => {
    expect(esHtml('<p>Texto</p>')).toBe(true);
    expect(esHtml('<ol><li>Uno</li></ol>')).toBe(true);
    expect(esHtml('El valor <p> va al final')).toBe(false);
    expect(esHtml(null)).toBe(false);
  });
});

describe('textoPlanoAHtml', () => {
  it('conserva los saltos de línea y escapa el HTML', () => {
    expect(textoPlanoAHtml('Uno\n\na < b')).toBe(
      '<p>Uno</p><p><br></p><p>a &lt; b</p>',
    );
    expect(textoPlanoAHtml('  ')).toBe('');
  });
});

describe('htmlEnLinea', () => {
  it('devuelve vacío cuando no hay contenido', () => {
    expect(htmlEnLinea(null)).toBe('');
    expect(htmlEnLinea('<p><br></p>')).toBe('');
  });

  it('quita los párrafos y agrega el punto final', () => {
    expect(htmlEnLinea('<p>Verificar el proceso</p>')).toBe(
      'Verificar el proceso.',
    );
  });

  it('une varios párrafos y listas en una sola línea', () => {
    expect(
      htmlEnLinea('<p>Evaluar:</p><ol><li>Uno</li><li>Dos</li></ol>'),
    ).toBe('Evaluar: Uno Dos.');
  });

  it('conserva el formato en línea y no duplica el punto', () => {
    expect(htmlEnLinea('<p>Revisar <strong>contratos</strong>.</p>')).toBe(
      'Revisar <strong>contratos</strong>.',
    );
    expect(htmlEnLinea('<p>Revisar <em>todo</em><br></p>')).toBe(
      'Revisar <em>todo</em>.',
    );
  });

  it('escapa el texto plano', () => {
    expect(htmlEnLinea('a < b')).toBe('a &lt; b.');
  });
});
