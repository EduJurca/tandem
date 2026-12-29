// mark.js — marca en la pantalla de la aplicación lo que hay que tocar, para la captura de un
// reporte: recuadro rojo y un texto que dice qué pasa ahí. Se pinta siempre igual.
//
// Se carga en la página que se va a capturar (su ruta la da `tandem-report mark-script`) y se llama:
//   tandemMark([{ sel: '#modelo', text: 'Falta: casilla «…»', missing: true }])
//   (captura de la pantalla entera, sin mover nada)        tandemMark([]) lo quita.
//
//   sel      selector de lo que se marca; el primero que se vea
//   text     qué pasa ahí, en una frase: «Falta: …», «Cambia: …», «Sobra: …», «Ahora: …»
//   missing  true si aún no existe: recuadro discontinuo en el hueco de debajo de `sel`
//   inside   true para poner el texto dentro del recuadro, arriba a la derecha: cuando fuera
//            taparía el título de lo siguiente o la ayuda de un campo
//
// Es sólo visual: no toca la aplicación y se va al recargar. Devuelve los `sel` que no ha encontrado.
window.tandemMark = function (marks) {
  var RED = '#e11d48';
  document.querySelectorAll('[data-tandem-mark]').forEach(function (n) { n.remove(); });
  function paint(style, text) {
    var n = document.createElement('div');
    n.setAttribute('data-tandem-mark', '');
    n.textContent = text || '';
    Object.assign(n.style, { position: 'fixed', zIndex: 2147483647, pointerEvents: 'none', boxSizing: 'border-box' }, style);
    document.body.appendChild(n);
    return n;
  }
  var notFound = [];
  marks.forEach(function (mark) {
    var el = [].slice.call(document.querySelectorAll(mark.sel)).find(function (n) { return n.getClientRects().length; });
    if (!el) { notFound.push(mark.sel); return; }
    var r = el.getBoundingClientRect();
    var box = mark.missing
      ? { x: r.left, y: r.bottom + 8, width: r.width, height: 28 }
      : { x: r.left - 5, y: r.top - 5, width: r.width + 10, height: r.height + 10 };
    paint({
      left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px',
      border: '3px ' + (mark.missing ? 'dashed' : 'solid') + ' ' + RED, borderRadius: '8px',
      background: mark.missing ? 'rgba(225,29,72,.08)' : 'transparent'
    });
    if (!mark.text) return;
    var label = paint({
      maxWidth: '560px', padding: '4px 10px', borderRadius: '6px', background: RED, color: '#fff',
      font: '700 13px/1.35 system-ui, sans-serif', boxShadow: '0 2px 6px rgba(0,0,0,.25)'
    }, mark.text);
    var t = label.getBoundingClientRect(), below = box.y + box.height + 4;
    if (mark.inside) {
      label.style.left = Math.max(4, box.x + box.width - t.width - 6) + 'px';
      label.style.top = Math.max(4, box.y + 6) + 'px';
      return;
    }
    // Debajo del recuadro si cabe; si no, encima. Nunca fuera de la pantalla.
    label.style.left = Math.max(4, Math.min(box.x, window.innerWidth - t.width - 4)) + 'px';
    label.style.top = (below + t.height <= window.innerHeight ? below : Math.max(4, box.y - t.height - 4)) + 'px';
  });
  return notFound;
};
