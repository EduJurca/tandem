// report.js — lo que hacen las páginas del reporte en el navegador. Va incrustado en cada una.
// Un solo guion para todas: cada parte mira si su trozo de página existe.
(function () {
  'use strict';
  var page = document.documentElement.dataset.page;
  var API = 'api/answers';
  var saved = {};  // id → respuesta guardada en el servidor
  var outdated = {};  // id → el visto bueno a algo que ha cambiado después: vuelve a estar por revisar
  var forms = [].slice.call(document.querySelectorAll('form.q'));
  var pointIds = document.querySelector('.menu').dataset.questions.split(' ').filter(Boolean);

  function request(method, url, body) {
    var options = { method: method, cache: 'no-store' };
    if (body) { options.headers = { 'Content-Type': 'application/json' }; options.body = JSON.stringify(body); }
    return fetch(url, options).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) throw new Error(data.error || 'No se ha podido guardar.');
        return data;
      });
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function when(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    return ' el ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() + ' a las ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function say(form, text, cls) {
    var s = form.querySelector('.q-state'); s.textContent = text; s.className = 'q-state' + (cls ? ' ' + cls : '');
  }
  function checked(form) { return form.querySelector('input[type=radio]:checked'); }
  function boxOf(form) { return form.closest('.card,.point'); }

  // ----- Pestañas y filtros (sólo en «Resumen»). Una pestaña por estado, como las columnas de la
  // tabla del resumen, más lo que falta por contestar; el grupo, el tipo y el buscador la afinan. La
  // pestaña y el grupo van en la dirección (items.html?view=closed&group=…): se pueden enlazar y
  // aguantan la recarga.
  var nav = document.querySelector('.filters');
  var search = document.getElementById('search');
  var state = { view: '', group: '', kind: '', text: '' };
  var boxes = [].slice.call(document.querySelectorAll('.card, .resolved'));
  function isResolved(el) { return el.classList.contains('resolved'); }
  function tabOf(el) { return isResolved(el) ? 'resolved' : el.dataset.status; }
  function inView(el) {
    if (state.view === 'all') return true;
    if (state.view === 'unanswered') return el.hasAttribute('data-q') && !saved[el.id];
    if (state.view === 'review') return el.classList.contains('needs-review');
    return tabOf(el) === state.view;
  }
  // Un punto resuelto en parte tiene tarjeta y caja: en «Todo» cuenta una vez.
  function counts(el) { return state.view === 'resolved' || !el.classList.contains('partly'); }
  // Sin mayúsculas ni tildes: «facturacion» encuentra «Facturación».
  function plain(text) { return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function textOf(el) {
    if (el.plainText === undefined) {
      el.plainText = plain([el.id.replace(/^r_/, ''), el.querySelector('.head').textContent, el.querySelector('h4').textContent, el.querySelector('dl').textContent].join(' '));
    }
    return el.plainText;
  }
  // Si pasa los filtros; `except`, el que no se mira. El tipo habla de lo que queda por hacer: con uno
  // elegido no salen resueltos.
  function passes(el, except) {
    return (except === 'group' || !state.group || el.dataset.group === state.group)
      && (except === 'kind' || !state.kind || (!isResolved(el) && el.dataset.kind === state.kind))
      && (!state.text || textOf(el).indexOf(state.text) >= 0);
  }
  // Los desplegables: cuántas hay de cada opción en esta pestaña y con los demás filtros; sin ninguna,
  // la opción no sale. Se rehacen sólo si cambian, para no cerrar uno que se esté mirando.
  var selects = nav ? [].slice.call(nav.querySelectorAll('select[data-filter]')).map(function (select) {
    return { el: select, name: select.dataset.filter, label: select.options[0].textContent, drawn: '',
      options: [].slice.call(select.options, 1).map(function (o) { return { value: o.value, text: o.textContent }; }) };
  }) : [];
  function countOptions() {
    selects.forEach(function (s) {
      var pool = boxes.filter(function (el) { return counts(el) && inView(el) && passes(el, s.name) && (s.name !== 'kind' || !isResolved(el)); });
      var list = s.options.map(function (o) {
        return { value: o.value, text: o.text, n: pool.filter(function (el) { return el.dataset[s.name] === o.value; }).length };
      }).filter(function (o) { return o.n || state[s.name] === o.value; });
      var drawn = JSON.stringify(list);
      if (drawn !== s.drawn) {
        s.drawn = drawn;
        s.el.textContent = '';
        [{ value: '', text: s.label }].concat(list).forEach(function (o) {
          var option = document.createElement('option'); option.value = o.value;
          option.textContent = o.value ? o.text + ' (' + o.n + ')' : o.text; s.el.appendChild(option);
        });
      }
      s.el.value = state[s.name];
      s.el.classList.toggle('on', !!state[s.name]);
      s.el.hidden = !list.length;
    });
  }
  function showActive() {
    var chips = [];
    selects.forEach(function (s) {
      var chosen = s.options.filter(function (o) { return o.value === state[s.name]; })[0];
      if (chosen) chips.push([s.name, chosen.text]);
    });
    if (state.text) chips.push(['text', '«' + search.value.trim() + '»']);
    var box = document.getElementById('active');
    box.textContent = '';
    chips.forEach(function (chip) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip'; b.dataset.clear = chip[0];
      b.textContent = chip[1] + ' ×'; b.setAttribute('aria-label', 'Quitar el filtro ' + chip[1]);
      box.appendChild(b);
    });
    document.getElementById('clear').hidden = !chips.length;
  }
  function paint() {
    if (!nav) return;
    var shown = 0, total = 0;
    boxes.forEach(function (el) {
      var here = inView(el), ok = here && passes(el);
      el.hidden = !ok;
      if (here && counts(el)) { total++; if (ok) shown++; }
    });
    document.querySelector('main').toggleAttribute('data-all', state.view === 'all');
    // Al cambiar los filtros, cada apartado vuelve a enseñar sólo los primeros.
    var now = JSON.stringify(state);
    if (now !== painted) { painted = now; opened10 = {}; }
    document.querySelectorAll('main > section').forEach(trim);
    document.querySelectorAll('.group').forEach(function (g) {
      var n = g.querySelectorAll('.card:not([hidden]),.resolved:not([hidden])').length, title = g.querySelector('h3');
      g.hidden = n === 0; var s = g.querySelector('[data-n]'); if (s) s.textContent = '· ' + n;
      // Con un grupo elegido, su subtítulo sobra: ya lo dice el filtro.
      title.hidden = !!state.group && !title.hasAttribute('data-keep');
      // Con todas sus tarjetas detrás del botón, el rótulo del grupo también espera.
      g.toggleAttribute('data-over', n > 0 && !g.querySelector('.card:not([hidden]):not([data-over]),.resolved:not([hidden]):not([data-over])'));
    });
    document.querySelectorAll('main > section').forEach(function (s) {
      var here = [].slice.call(s.querySelectorAll('.card:not([hidden]),.resolved:not([hidden])')), count = s.querySelector('[data-sec-n]');
      s.hidden = !here.length; if (count) count.textContent = '· ' + here.filter(counts).length;
    });
    document.getElementById('nothing').hidden = shown > 0 || boxes.some(function (el) { return !el.hidden; });
    // Cuántas quedan con los filtros puestos; sin filtros ya lo dice la pestaña.
    document.getElementById('count').textContent = state.group || state.kind || state.text ? shown + ' de ' + total : '';
    countOptions();
    showActive();
  }
  // Diez por apartado: el resto, detrás de un botón. Si sobran una o dos se enseñan, que el botón
  // ocuparía lo mismo.
  var LIMIT = 10, opened10 = {}, painted = '';
  function trim(section) {
    var list = section.querySelectorAll('.card:not([hidden]),.resolved:not([hidden])'), extra = list.length - LIMIT, more = section.querySelector('.more');
    var cut = extra > 2 && !opened10[section.id];
    list.forEach(function (el, i) { el.toggleAttribute('data-over', cut && i >= LIMIT); });
    if (!more) {
      more = document.createElement('button'); more.type = 'button'; more.className = 'more';
      more.addEventListener('click', function () {
        opened10[section.id] = !opened10[section.id]; paint();
        if (!opened10[section.id]) section.scrollIntoView({ block: 'start' });
      });
      section.appendChild(more);
    }
    more.hidden = extra <= 2;
    more.setAttribute('aria-expanded', cut ? 'false' : 'true');
    more.textContent = cut ? 'Ver ' + extra + ' más' : section.id === 'resolved' ? 'Ver sólo los 10 primeros' : 'Ver sólo las 10 primeras';
  }
  // Una caja que espera detrás del botón de su apartado: se abre el apartado.
  function uncover(el) {
    if (!el.closest('[data-over]')) return false;
    opened10[el.closest('main > section').id] = true; paint();
    return true;
  }
  // La pestaña y el grupo, a la dirección. El ancla sólo se conserva si es a donde se está yendo: si no,
  // al recargar se volvería a ella.
  function writeUrl(keepHash) {
    var query = new URLSearchParams({ view: state.view });
    if (state.group) query.set('group', state.group);
    try { history.replaceState(null, '', location.pathname + '?' + query + (keepHash ? location.hash : '')); } catch (_) { /* abierta como fichero */ }
  }
  // Al cambiar de pestaña el grupo se mantiene y el tipo se quita: cada una tiene los suyos.
  function setView(view, keepHash) {
    if (view !== state.view) state.kind = '';
    state.view = view;
    nav.querySelectorAll('[data-view]').forEach(function (b) {
      if (b.dataset.view === view) { b.setAttribute('aria-current', 'true'); b.hidden = false; } else b.removeAttribute('aria-current');
    });
    paint(); writeUrl(keepHash);
  }
  function setFilter(name, value) {
    state[name] = value;
    if (name === 'text' && !value) search.value = '';
    paint(); writeUrl();
  }
  // «Resumen» son dos pantallas, el resumen y la lista debajo.
  var list = document.getElementById('list'), overview = document.getElementById('overview');
  function slide(top, smooth) {
    var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: top, behavior: smooth && !calm ? 'smooth' : 'instant' });
  }
  function listTop() { return Math.round(list.getBoundingClientRect().top + window.scrollY - document.querySelector('.menu').offsetHeight); }
  function toList(smooth) { slide(listTop(), smooth); }
  // Al parar entre las dos se sigue hacia donde se iba: a la lista, o al final del resumen. (El ajuste
  // propio de CSS, scroll-snap, va a la más cercana: con un giro corto de rueda devolvía al mismo sitio.)
  function settleBetween() {
    var lastY = window.scrollY, down = true, timer = null;
    function settle() {
      var y = window.scrollY, top = listTop(), end = Math.max(0, Math.round(overview.getBoundingClientRect().bottom + y - window.innerHeight));
      if (y > end + 1 && y < top - 1) slide(down ? top : end, true);
    }
    var native = 'onscrollend' in window;
    window.addEventListener('scroll', function () {
      if (window.scrollY !== lastY) down = window.scrollY > lastY;
      lastY = window.scrollY;
      if (!native) { clearTimeout(timer); timer = setTimeout(settle, 160); }
    }, { passive: true });
    if (native) window.addEventListener('scrollend', settle);
  }
  function dropFilters() { state.group = state.kind = state.text = ''; search.value = ''; }
  // Una tarjeta que no está a la vista: se abre su pestaña, sin filtros, y su apartado.
  function goTo(el) {
    if (boxes.indexOf(el) < 0) return false;
    var moved = el.hidden;
    if (moved) { dropFilters(); setView(tabOf(el), true); }
    return uncover(el) || moved;
  }
  if (nav) {
    // Lo que miden las dos barras, para que un salto a una tarjeta no la deje debajo.
    var measure = function () {
      document.documentElement.style.setProperty('--nav-h', (nav.offsetHeight + document.querySelector('.menu').offsetHeight) + 'px');
    };
    if (window.ResizeObserver) new ResizeObserver(measure).observe(nav);
    measure();
    nav.querySelectorAll('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        setView(b.dataset.view);
        // Si se había bajado, la pestaña nueva se enseña desde su principio.
        var over = nav.getBoundingClientRect().bottom - document.querySelector('main').getBoundingClientRect().top;
        if (over > 0) window.scrollBy(0, -over);
      });
    });
    selects.forEach(function (s) { s.el.addEventListener('change', function () { setFilter(s.name, s.el.value); }); });
    search.addEventListener('input', function () { state.text = plain(search.value.trim()); paint(); });
    document.getElementById('clear').addEventListener('click', function () { dropFilters(); paint(); writeUrl(); });
    document.getElementById('active').addEventListener('click', function (ev) {
      var chip = ev.target.closest('[data-clear]'); if (chip) setFilter(chip.dataset.clear, '');
    });
    settleBetween();
    document.getElementById('go-list').addEventListener('click', function () { toList(true); });
    // Un número del resumen pone su pestaña y su grupo y baja a la lista. Con Ctrl, Cmd o el botón de en
    // medio sigue siendo un enlace.
    overview.addEventListener('click', function (ev) {
      var a = ev.target.closest('a.cell,a.tally'); if (!a || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      ev.preventDefault();
      var to = new URL(a.href).searchParams;
      dropFilters(); state.group = to.get('group') || ''; setView(to.get('view')); toList(true);
    });
    // Un enlace a una caja que no está a la vista abre su pestaña antes de saltar.
    document.addEventListener('click', function (ev) {
      var a = ev.target.closest('a[href^="#"]'); if (!a) return;
      var target = document.getElementById(a.getAttribute('href').slice(1));
      if (target) goTo(target);
    });
    document.getElementById('go-unanswered').addEventListener('click', function () {
      dropFilters(); setView('unanswered');
      var first = document.querySelector('.card[data-q]:not([hidden])');
      if (first) { foldCard(first, false); first.scrollIntoView({ block: 'start' }); }
    });
    // Con pestaña en la dirección se entra en la lista; sin ella, en el resumen, con la primera pestaña que
    // tenga algo puesta debajo (nunca «Por contestar»: las respuestas aún no se han leído). Al recargar o
    // al volver atrás manda el navegador, que recuerda dónde se estaba.
    var asked = new URLSearchParams(location.search), views = [].slice.call(nav.querySelectorAll('[data-view]')).map(function (b) { return b.dataset.view; });
    if (boxes.some(function (el) { return el.dataset.group === asked.get('group'); })) state.group = asked.get('group');
    var first = ['open', 'closed', 'deferred', 'other', 'resolved'].filter(function (view) { return boxes.some(function (el) { return tabOf(el) === view; }); })[0] || 'all';
    var given = views.indexOf(asked.get('view')) >= 0, arrival = performance.getEntriesByType('navigation')[0];
    state.view = given ? asked.get('view') : first;
    if (given && !(arrival && /reload|back_forward/.test(arrival.type))) window.addEventListener('DOMContentLoaded', function () { if (!location.hash) toList(false); });
    [].forEach.call(nav.querySelectorAll('[data-view]'), function (b) { if (b.dataset.view === state.view) { b.setAttribute('aria-current', 'true'); b.hidden = false; } });
    paint();
  }

  // ----- Tarjetas y resueltos plegables: plegado, una línea con lo que lo identifica. Con más de diez,
  // salen plegados. Se recuerda por reporte sólo lo que se ha plegado o desplegado a mano.
  var foldKey = 'report-folds:' + document.title, byHand = {}, foldAtFirst = boxes.length > LIMIT;
  try { byHand = JSON.parse(localStorage.getItem(foldKey)) || {}; } catch (_) { /* nada guardado */ }
  function foldCard(card, yes) {
    card.classList.toggle('folded', yes);
    card.querySelector('.fold').setAttribute('aria-expanded', yes ? 'false' : 'true');
  }
  function foldByHand(list, yes) {
    list.forEach(function (card) { foldCard(card, yes); byHand[card.id] = yes; });
    try { localStorage.setItem(foldKey, JSON.stringify(byHand)); } catch (_) { /* sin almacenamiento: no se recuerda */ }
  }
  // Llegar a una tarjeta por su enlace abre su pestaña y su apartado, y la despliega.
  function reveal() {
    var target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    if (!target || boxes.indexOf(target) < 0) return;
    var moved = goTo(target);
    if (target.classList.contains('folded')) { foldCard(target, false); moved = true; }
    if (moved) target.scrollIntoView({ block: 'start' });
  }
  boxes.forEach(function (card) {
    if (card.id in byHand ? byHand[card.id] : foldAtFirst) foldCard(card, true);
    card.querySelector('.top').addEventListener('click', function (ev) {
      if (ev.target.closest('a')) return;
      foldByHand([card], !card.classList.contains('folded'));
    });
  });
  if (nav) {
    document.getElementById('fold-all').addEventListener('click', function () { foldByHand(boxes, true); });
    document.getElementById('unfold-all').addEventListener('click', function () { foldByHand(boxes, false); });
    window.addEventListener('hashchange', reveal);
    reveal();
  }

  // ----- Preguntas: lo contestado se lee del servidor al abrir y se guarda con «Guardar».
  function setCount(name, n) {
    var s = document.querySelector('[data-q-count="' + name + '"]'); if (!s) return;
    s.textContent = n;
    // Una vista a cero no sale, salvo que sea la que se está mirando.
    var view = s.closest('[data-view]'); view.hidden = n === 0 && state.view !== view.dataset.view;
  }
  function countAnswers() {
    var n = forms.filter(function (f) { return saved[f.dataset.id]; }).length, total = forms.length;
    // Se avisa de lo que falta, no de lo que ya está: con todo contestado no se dice nada.
    var left = total - n;
    document.querySelectorAll('[data-answered]').forEach(function (s) { s.textContent = !left ? '' : left === 1 ? 'Falta 1 por contestar' : 'Faltan ' + left + ' por contestar'; });
    document.querySelectorAll('[data-missing-box]').forEach(function (b) { b.hidden = !left; });
    setCount('unanswered', total - n);
    setCount('review', document.querySelectorAll('.card.needs-review').length);
    // Lo de hoy que falta por contestar: en la barra y en el inicio.
    var missing = pointIds.filter(function (id) { return !saved[id]; });
    document.querySelectorAll('[data-unanswered]').forEach(function (s) { s.textContent = missing.length; });
    document.querySelectorAll('.menu [data-unanswered]').forEach(function (s) { s.hidden = !missing.length; });
    document.querySelectorAll('[data-question]').forEach(function (li) { li.hidden = missing.indexOf(li.dataset.question) < 0; });
    document.querySelectorAll('[data-all-answered]').forEach(function (p) { p.hidden = missing.length > 0; });
    document.querySelectorAll('[data-question-list]').forEach(function (ul) { ul.hidden = !missing.length; });
    // Lo terminado que falta por mirar: en su pestaña y en el inicio. No cuenta como pregunta.
    document.querySelectorAll('[data-reviews]').forEach(function (s) {
      var left = s.dataset.reviews.split(' ').filter(function (id) { return id && !saved[id]; }).length, panel = s.closest('[data-review-panel]');
      s.textContent = left;
      if (panel) { panel.querySelector('.go').hidden = !left; panel.querySelector('[data-nothing-left]').hidden = left > 0; }
    });
    // En una investigación: en cada tarjeta, si falta el visto bueno; y arriba, el enlace a la primera sin revisar.
    document.querySelectorAll('[data-your-review]').forEach(function (s) {
      var a = saved[s.dataset.yourReview];
      s.textContent = !a ? 'Falta tu visto bueno' : a.option === 1 ? 'Le has dado el visto bueno' : 'Has pedido un cambio';
      s.className = 'rs-chip ' + (a && a.option === 1 ? 'rs-ok' : 'rs-partial');
    });
    document.querySelectorAll('[data-next-review]').forEach(function (a) {
      var next = a.dataset.nextReview.split(' ').filter(function (id) { return !saved[id]; })[0];
      a.hidden = !next; if (next) a.href = '#box-' + next;
    });
    document.querySelectorAll('[data-reviewed]').forEach(function (li) { li.hidden = !!saved[li.dataset.reviewed]; li.parentNode.hidden = !li.parentNode.querySelector('li:not([hidden])'); });
    // Sin nada que contestar, el inicio no manda a contestar: lleva a lo que está en marcha.
    document.querySelectorAll('[data-go-answer]').forEach(function (a) { a.hidden = !missing.length; });
    document.querySelectorAll('[data-go-running]').forEach(function (a) { a.hidden = missing.length > 0; });
  }
  // Contestada: la pregunta se recoge. Sólo en las tarjetas; en «Tareas» se queda entera.
  function collapse(form, yes) {
    var box = boxOf(form), isCard = box.classList.contains('card');
    if (!isCard) yes = false;
    form.classList.toggle('collapsed', yes);
    form.querySelector('.edit').hidden = !yes;
    form.querySelector('.remove').hidden = yes || !saved[form.dataset.id];
    form.querySelector('.q-note').classList.toggle('empty', !form.querySelector('textarea').value.trim());
    if (isCard) box.querySelectorAll('.quote,.clar').forEach(function (d) { d.open = !yes; });
  }
  // Pone en el formulario lo guardado (o lo vacía) y marca la caja.
  function fill(form) {
    var a = saved[form.dataset.id], box = boxOf(form), lost = form.querySelector('.q-lost');
    form.querySelectorAll('input[type=radio]').forEach(function (i) {
      i.checked = !!a && a.option_text != null && i.dataset.text === a.option_text;
    });
    form.querySelector('textarea').value = a ? a.text || '' : '';
    // La opción se reconoce por su texto: si la pregunta cambió después, se dice en vez de marcar otra.
    var gone = !!a && a.option_text != null && !checked(form);
    lost.hidden = !gone;
    lost.textContent = gone ? 'Marcaste «' + a.option_text + '», pero esa opción ya no está. Elige otra y guarda.' : '';
    box.classList.toggle('is-answered', !!a);
    // Contestada ANTES de la aclaración: vuelve a salir para mirarla (las dos fechas son ISO locales).
    var clarified = box.dataset.clarified, review = !!a && !!clarified && a.date < clarified, flag = box.querySelector('.review');
    box.classList.toggle('needs-review', review); if (flag) flag.hidden = !review;
    box.querySelector('.answered').hidden = !a;
    // Lo marcado como nuevo en un punto que se volvió a preguntar deja de serlo al contestarlo.
    box.querySelectorAll('.new-mark').forEach(function (n) { n.hidden = !!a; });
    collapse(form, !!a && !review && !gone);
    say(form, a ? 'Guardada' + when(a.date) + '.' : '', a ? 'ok' : '');
  }
  function changed(form) {
    var a = saved[form.dataset.id], m = checked(form), text = form.querySelector('textarea').value.trim();
    if (!a) return !!m || text !== '';
    return (m ? m.dataset.text : null) !== a.option_text || text !== (a.text || '');
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('.q .edit'); if (b) collapse(b.closest('form'), false);
  });
  forms.forEach(function (form) {
    var id = form.dataset.id;
    function onChange() {
      var a = saved[id];
      if (changed(form)) say(form, 'Cambios sin guardar.', 'pending');
      else say(form, a ? 'Guardada' + when(a.date) + '.' : '', a ? 'ok' : '');
    }
    form.addEventListener('change', onChange);
    form.addEventListener('input', onChange);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var m = checked(form), text = form.querySelector('textarea').value.trim();
      if (!m && !text) { say(form, 'Marca una opción o escribe algo antes de guardar.', 'bad'); return; }
      say(form, 'Guardando…', '');
      // Con la pregunta y la opción tal como se ven aquí: si los datos ya dicen otra cosa, no se guarda.
      request('POST', API, { id: id, question: form.dataset.asked, option: m ? Number(m.value) : null, option_text: m ? m.dataset.text : null, text: text }).then(function (d) {
        saved[id] = d.answer; answeredHere[id] = true; fill(form); hideAnswered(); countAnswers(); paint();
      }).catch(function (err) { say(form, err.message || 'No se ha podido guardar.', 'bad'); });
    });
    form.querySelector('.remove').addEventListener('click', function () {
      request('DELETE', API + '?id=' + encodeURIComponent(id)).then(function () {
        delete saved[id]; fill(form); hideAnswered(); say(form, 'Respuesta quitada.', ''); countAnswers(); paint();
      }).catch(function (err) { say(form, err.message || 'No se ha podido quitar.', 'bad'); });
    });
  });
  // ----- «Por revisar»: el visto bueno de lo terminado. «Está bien» se guarda al pulsarlo; «Hay que cambiar
  // algo» pide decir qué. Lo que está bien se va de la lista al momento; lo que hay que cambiar se pliega y
  // se va al recargar. Los dos esperan en «Decidido».
  var verdicts = [].slice.call(document.querySelectorAll('form.verdict'));
  function foldReview(box, yes) {
    var fold = box.querySelector('.fold'); if (!fold) return;  // en una investigación la respuesta no se pliega
    box.classList.toggle('folded', yes); fold.setAttribute('aria-expanded', yes ? 'false' : 'true');
  }
  function fillVerdict(form, keepText) {
    var a = saved[form.dataset.id], old = !a && outdated[form.dataset.id], box = form.closest('.to-review'), area = form.querySelector('textarea');
    box.querySelector('.changed-mark').hidden = !old;
    box.classList.toggle('is-answered', !!a);
    box.querySelector('.answered').hidden = !a;
    box.querySelectorAll('.new-mark').forEach(function (n) { n.hidden = !!a; });
    form.querySelectorAll('[data-option]').forEach(function (b) { b.classList.toggle('chosen', !!a && a.option === Number(b.dataset.option)); });
    form.querySelector('.remove').hidden = !a;
    if (!keepText) { area.value = a && a.option === 2 ? a.text || '' : ''; form.querySelector('.why').hidden = !(a && a.option === 2); }
    if (old) say(form, 'Dijiste «Está bien»' + when(old.date) + ', pero ha cambiado después: míralo otra vez.', 'pending');
    else say(form, a ? 'Guardada' + when(a.date) + '.' : '', a ? 'ok' : '');
  }
  // Si se está escribiendo qué hay que cambiar, y aún no se ha enviado.
  function writingVerdict(form) {
    var a = saved[form.dataset.id], text = form.querySelector('textarea').value.trim();
    return !!text && !(a && a.option === 2 && a.text === text);
  }
  verdicts.forEach(function (form) {
    var id = form.dataset.id, box = form.closest('.to-review'), why = form.querySelector('.why'), area = form.querySelector('textarea');
    function send(option, text) {
      say(form, 'Guardando…', '');
      request('POST', API, { id: id, question: form.dataset.asked, mark: form.dataset.mark, option: option, option_text: form.querySelector('[data-option="' + option + '"]').textContent, text: text }).then(function (d) {
        saved[id] = d.answer; answeredHere[id] = option !== 1; fillVerdict(form); foldReview(box, true); hideAnswered(); countAnswers();
      }).catch(function (err) { say(form, err.message || 'No se ha podido guardar.', 'bad'); });
    }
    box.querySelector('.top').addEventListener('click', function () { foldReview(box, !box.classList.contains('folded')); });
    form.querySelector('.yes').addEventListener('click', function () { send(1, ''); });
    form.querySelector('.no').addEventListener('click', function () { why.hidden = false; area.focus(); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var text = area.value.trim();
      if (!text) { say(form, 'Escribe qué hay que cambiar.', 'bad'); return; }
      send(2, text);
    });
    form.querySelector('.remove').addEventListener('click', function () {
      request('DELETE', API + '?id=' + encodeURIComponent(id)).then(function () {
        delete saved[id]; fillVerdict(form); hideAnswered(); say(form, 'Respuesta quitada.', ''); countAnswers();
      }).catch(function (err) { say(form, err.message || 'No se ha podido quitar.', 'bad'); });
    });
  });
  // En «Tareas › Para decidir» sólo sale lo que espera respuesta (o vuelve por revisar). Lo que se
  // contesta aquí mismo se queda a la vista hasta recargar: no desaparece al guardar. Un punto de hoy ya
  // contestado pasa a «Decidido», arriba, hasta que la sesión lo recoja; la pregunta de una tarjeta se
  // queda en su tarjeta.
  var answeredHere = {};
  function hideAnswered() {
    var boxes = [].slice.call(document.querySelectorAll('section[data-part="decide"] .point')), waiting = [];
    boxes.forEach(function (box) {
      var lost = box.querySelector('.q-lost');
      var settled = box.classList.contains('is-answered') && !box.classList.contains('needs-review') && !(lost && !lost.hidden);
      box.hidden = settled && !answeredHere[box.id];
      if (settled && !box.hasAttribute('data-from-item')) waiting.push(box);
    });
    // Lo revisado, igual; pero lo que está bien no se queda hasta recargar.
    verdicts.forEach(function (form) {
      var box = form.closest('.to-review');
      box.hidden = !!saved[box.id] && !answeredHere[box.id];
      if (saved[box.id]) waiting.push(box);
    });
    var review = document.querySelector('section[data-part="review"]');
    if (review) {
      document.querySelector('[data-nothing-to-review]').hidden = verdicts.some(function (form) { return !form.closest('.to-review').hidden; });
      if (review.shorten) review.shorten();
    }
    var none = document.querySelector('[data-nothing-to-decide]');
    if (none) none.hidden = boxes.some(function (box) { return !box.hidden; });
    var list = document.querySelector('[data-answered-waiting]'); if (!list) return;
    list.textContent = '';
    waiting.forEach(function (box) {
      var a = saved[box.id], li = document.createElement('li'), tag = document.createElement('span'), title = document.createElement('span');
      var told = document.createElement('span'), change = document.createElement('a'), d = new Date(a.date);
      tag.className = 'waiting-tag'; tag.textContent = 'Contestado, a la espera de que lo coja la sesión';
      title.className = 'waiting-title'; title.textContent = box.querySelector('h4').textContent;
      told.className = 'you-said';
      told.textContent = 'Dijiste' + (isNaN(d) ? '' : ', el ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' a las ' + d.getHours() + ':' + pad(d.getMinutes()))
        + ': ' + [a.option_text, a.text ? '«' + a.text + '»' : ''].filter(Boolean).join(' · ');
      change.className = 'change'; change.href = '#' + box.id; change.textContent = 'Cambiar la respuesta';
      // Vuelve a «Para decidir» con su formulario, y ahí se queda hasta recargar.
      change.addEventListener('click', function () { answeredHere[box.id] = true; hideAnswered(); if (box.classList.contains('to-review')) foldReview(box, false); });
      li.dataset.waiting = box.id;
      li.appendChild(tag); li.appendChild(title); li.appendChild(told); li.appendChild(change); list.appendChild(li);
    });
    list.hidden = !waiting.length;
    document.querySelectorAll('[data-nothing-decided]').forEach(function (p) { p.hidden = waiting.length > 0; });
    document.querySelectorAll('[data-decided-count]').forEach(function (s) { s.textContent = Number(s.dataset.lines) + waiting.length; });
  }
  // Lo que se está escribiendo cruza la recarga: se apunta antes y se vuelve a poner después, sin guardarlo.
  var writingKey = 'report-writing-' + page;
  function keepWriting() {
    var list = forms.filter(changed).map(function (f) {
      var m = checked(f);
      return { id: f.dataset.id, question: f.dataset.asked, option_text: m ? m.dataset.text : null, text: f.querySelector('textarea').value };
    }).concat(verdicts.filter(writingVerdict).map(function (f) { return { id: f.dataset.id, text: f.querySelector('textarea').value }; }));
    if (list.length) sessionStorage.setItem(writingKey, JSON.stringify(list));
  }
  function restoreWriting() {
    var list = JSON.parse(sessionStorage.getItem(writingKey) || '[]'), gone = [];
    sessionStorage.removeItem(writingKey);
    list.forEach(function (w) {
      var form = forms.concat(verdicts).filter(function (f) { return f.dataset.id === w.id; })[0];
      if (!form) { if (w.text.trim()) gone.push('«' + w.text.trim() + '»'); return; }
      answeredHere[w.id] = true;  // a la vista, aunque ya estuviera contestada
      form.querySelector('textarea').value = w.text;
      if (verdicts.indexOf(form) >= 0) { form.querySelector('.why').hidden = false; foldReview(form.closest('.to-review'), false); say(form, 'Sin enviar.', 'pending'); return; }
      // La opción vuelve por su texto, esté donde esté. Si la pregunta es otra o esa opción ya no está, se
      // pide otra vez: un «Sí» a lo de antes no vale para lo de ahora.
      var same = form.dataset.asked === w.question, lost = !!w.option_text;
      form.querySelectorAll('input[type=radio]').forEach(function (i) {
        i.checked = same && i.dataset.text === w.option_text; if (i.checked) lost = false;
      });
      collapse(form, false);
      say(form, lost ? 'La pregunta ha cambiado: marca otra vez la opción.' : 'Cambios sin guardar.', lost ? 'bad' : 'pending');
    });
    if (gone.length) showNotice('La pregunta que estabas contestando ya no está. Habías escrito ' + gone.join(' y ') + '. Pulsa para cerrar.', function () { notice.remove(); notice = null; });
  }
  // Lo guardado en otra pestaña se trae sin pisar lo que se está escribiendo aquí.
  function load(keepTouched) {
    var touched = keepTouched ? forms.filter(changed) : [];
    return request('GET', API).then(function (d) {
      saved = d.answers || {}; outdated = d.outdated || {};
      forms.forEach(function (f) { if (touched.indexOf(f) < 0) fill(f); });
      verdicts.forEach(function (f) { fillVerdict(f, keepTouched && writingVerdict(f)); });
      if (!keepTouched) restoreWriting();
      hideAnswered(); countAnswers(); paint();
      // Al entrar sin decir a qué parte y sin nada que contestar, se abre lo que haya por revisar o, si no
      // hay, «En marcha».
      if (!opened) {
        opened = true;
        if (tabs.length && !location.hash && !document.querySelector('section[data-part="decide"] .point:not([hidden])')) showPart(document.querySelector('.to-review:not([hidden])') ? 'review' : 'in-progress');
        else if (tabs.length && location.hash) showPart();
      }
    });
  }
  var opened = false;
  countAnswers();
  load(false).catch(function () {
    // Abierta sin su servidor: se ve todo, pero no se puede guardar.
    var warn = document.getElementById('no-server'); if (warn) warn.hidden = false;
    forms.forEach(function (f) { f.querySelector('button[type=submit]').disabled = true; });
  });

  // ----- Capturas: se amplían al pulsarlas.
  var viewer = document.getElementById('viewer'), big = viewer.querySelector('img'), caption = viewer.querySelector('p');
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('.zoom'); if (!b) return;
    var i = b.querySelector('img'); big.src = i.currentSrc || i.src; big.alt = i.alt; caption.textContent = i.alt;
    viewer.showModal();
  });
  viewer.addEventListener('click', function () { viewer.close(); });

  // ----- Las fuentes de una investigación: cada número abre la suya. Se cierra también pulsando fuera.
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('.rs-cite'), d = b && document.getElementById('source-' + b.dataset.source);
    if (d) { d.showModal(); d.scrollTop = 0; } else if (ev.target.classList.contains('rs-dialog')) ev.target.close();
  });

  // ----- Al día sin recargar a mano: cada 2 s pregunta al servidor si la página o las respuestas
  // han cambiado. Si cambió la página, recarga en el mismo sitio; con algo escrito sin guardar, avisa.
  var scrollKey = 'report-scroll-' + page, seen = null, notice = null;
  var y = sessionStorage.getItem(scrollKey);
  if (y !== null) { sessionStorage.removeItem(scrollKey); window.addEventListener('load', function () { window.scrollTo(0, +y); }); }
  function reload() { keepWriting(); sessionStorage.setItem(scrollKey, String(window.scrollY)); location.reload(); }
  function showNotice(text, onClick) {
    if (notice) notice.remove();
    notice = document.createElement('button'); notice.type = 'button'; notice.className = 'live-notice';
    notice.textContent = text; notice.addEventListener('click', onClick); document.body.appendChild(notice);
  }
  function warnChanged() { showNotice('Hay cambios en la página. Pulsa aquí para verlos: lo que estás escribiendo no se pierde.', reload); }
  function showError(message) {
    var p = document.getElementById('data-error');
    p.hidden = !message;
    p.textContent = message ? 'Los datos del reporte tienen un error y la página no se ha rehecho: ' + message : '';
  }
  // Los agentes que están trabajando, en cada lista [data-agents]: qué hace cada uno y cuánto lleva. En
  // «Tareas» cada uno va en su caja, con cuándo empezó y su última señal.
  function ago(iso) {
    var seconds = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 1000));
    return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min';
  }
  // ----- Comentarios a un agente o sobre una tarea, desde «Tareas › En marcha». La página
  // sólo las guarda: se las pasa la sesión que lanzó al agente, que marca cada una. Lo que se está
  // escribiendo se recuerda: ni un refresco ni que el agente acabe en ese momento lo borran.
  var NOTES = 'api/messages', notes = [], working = [], targets = {}, waitingReview = 0;
  var reviewBox = document.querySelector('[data-review]');
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
  function draft(key, value) {
    var k = 'report-note:' + document.title + ':' + key;
    try {
      if (value === undefined) return localStorage.getItem(k) || '';
      if (value) localStorage.setItem(k, value); else localStorage.removeItem(k);
    } catch (_) { /* sin almacenamiento: no se recuerda */ }
    return '';
  }
  function clock(iso) { var d = new Date(iso); return isNaN(d) ? '' : ' a las ' + d.getHours() + ':' + pad(d.getMinutes()); }
  function keyOf(m) { return m.agent ? 'agent:' + m.agent.id : 'line:' + (m.line ? m.line.text : ''); }
  function noteLine(m) {
    var box = el('div', 'note-line s-' + m.status), status = el('p', 'note-status');
    box.dataset.note = m.id;
    box.appendChild(el('p', 'note-text', m.text));
    status.textContent = m.status === 'sent' ? 'Enviado' + clock(m.date) + ', sin leer'
      : m.status === 'delivered' ? 'Pasado al agente' + clock(m.delivered) : 'Hecho' + clock(m.done || m.delivered);
    if (m.status === 'sent') {
      var remove = el('button', 'unsend', 'Quitar'); remove.type = 'button';
      remove.addEventListener('click', function () {
        request('DELETE', NOTES + '?id=' + encodeURIComponent(m.id)).then(function () {
          notes = notes.filter(function (n) { return n.id !== m.id; }); paintNotes();
        }).catch(function (err) { status.textContent = err.message || 'No se ha podido quitar.'; });
      });
      status.appendChild(remove);
    }
    box.appendChild(status);
    if (m.reply) box.appendChild(el('p', 'note-reply', 'Contestación' + clock(m.reply.date) + ': ' + m.reply.text));
    return box;
  }
  // Bajo su destinatario, cada nota con su estado. Cuando el destinatario ya no está en la página (el
  // agente terminó), las que no llegaron a pasarse se quedan en «Para la revisión», y las demás, con su
  // contestación, en «Tus comentarios» hasta que la persona las quite.
  function lastMoment(m) { return Math.max.apply(null, [m.date, m.delivered, m.done, m.reply && m.reply.date].map(function (d) { return +new Date(d) || 0; })); }
  function dismissButton(m, li) {
    var b = el('button', 'dismiss', 'Quitar'); b.type = 'button';
    b.setAttribute('aria-label', 'Quitar este comentario de la lista');
    b.addEventListener('click', function () {
      request('DELETE', NOTES + '?hide=1&id=' + encodeURIComponent(m.id)).then(function () {
        notes = notes.filter(function (n) { return n.id !== m.id; }); paintNotes();
      }).catch(function (err) { li.querySelector('.note-status').textContent = err.message || 'No se ha podido quitar.'; });
    });
    return b;
  }
  function listNotes(box, list, dismissable) {
    var ul = box.querySelector('ul'); ul.textContent = '';
    list.forEach(function (m) {
      var li = el('li'); li.appendChild(el('b', '', m.agent ? m.agent.what : m.line ? m.line.text : '')); li.appendChild(noteLine(m));
      if (dismissable) li.appendChild(dismissButton(m, li));
      ul.appendChild(li);
    });
    box.hidden = !list.length;
  }
  function paintNotes() {
    if (!reviewBox) return;
    var shown = {};
    Object.keys(targets).forEach(function (key) {
      var list = targets[key].list; list.textContent = '';
      notes.forEach(function (m) { if (keyOf(m) === key) { shown[m.id] = true; list.appendChild(noteLine(m)); } });
    });
    var orphans = notes.filter(function (m) { return !shown[m.id]; });
    var left = orphans.filter(function (m) { return m.status === 'sent'; });
    listNotes(reviewBox, left);
    // Lo último, arriba. No suma en la pestaña: ya no hay nada en marcha.
    listNotes(document.querySelector('[data-answered-notes]'), orphans.filter(function (m) { return m.status !== 'sent'; })
      .sort(function (a, b) { return lastMoment(b) - lastMoment(a); }), true);
    waitingReview = left.length; countRunning();
  }
  function loadNotes() {
    if (!reviewBox) return;
    request('GET', NOTES).then(function (d) { notes = (d.messages || []).filter(function (m) { return !m.hidden; }); paintNotes(); }).catch(function () {});
  }
  // «Añadir Comentario»: la caja para escribir y, encima, las notas ya enviadas.
  function noteUI(li, key, target) {
    var list = el('div', 'notes'), open = el('button', 'say', 'Añadir Comentario'), form = el('form', 'say-box');
    var area = el('textarea'), send = el('button', '', 'Enviar'), cancel = el('button', 'cancel', 'Cancelar'), said = el('span', 'note-state');
    open.type = 'button'; cancel.type = 'button'; send.type = 'submit';
    area.rows = 2; area.maxLength = 2000; area.placeholder = 'Una aclaración o un detalle…';
    area.setAttribute('aria-label', 'Nota para ' + (target.agent ? 'el agente' : 'quien lo lleva'));
    said.setAttribute('aria-live', 'polite');
    form.appendChild(area); form.appendChild(send); form.appendChild(cancel); form.appendChild(said);
    function show(yes) { form.hidden = !yes; open.hidden = yes; }
    area.value = draft(key); show(!!area.value);
    open.addEventListener('click', function () { show(true); area.focus(); });
    cancel.addEventListener('click', function () { area.value = ''; draft(key, ''); said.textContent = ''; show(false); });
    area.addEventListener('input', function () { draft(key, area.value); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var text = area.value.trim();
      if (!text) { said.textContent = 'Escribe algo antes de enviar.'; return; }
      said.textContent = 'Enviando…';
      request('POST', NOTES, { agent: target.agent || null, line: target.line || null, text: text }).then(function (d) {
        notes.push(d.message); area.value = ''; draft(key, ''); said.textContent = ''; show(false); paintNotes();
      }).catch(function (err) { said.textContent = err.message || 'No se ha podido enviar.'; });
    });
    li.appendChild(list); li.appendChild(open); li.appendChild(form);
    targets[key] = { list: list, area: area };
  }
  if (reviewBox) {
    document.querySelectorAll('li[data-line]').forEach(function (li) {
      noteUI(li, 'line:' + li.dataset.line, { line: { n: li.dataset.n || null, text: li.dataset.line } });
    });
    loadNotes();
  }
  // El número de la pestaña «En marcha»: las tareas, los agentes en vivo y los comentarios por revisar.
  function countRunning() {
    document.querySelectorAll('[data-nothing-running]').forEach(function (p) { p.hidden = working.length + waitingReview > 0; });
    document.querySelectorAll('[data-running-count]').forEach(function (s) { s.textContent = Number(s.dataset.lines) + working.length + waitingReview; });
    // (un agente que ya ha terminado conserva su caja mientras se le está escribiendo)
    document.querySelectorAll('[data-agents-box]').forEach(function (box) { box.hidden = !box.querySelector('[data-agents] li'); });
  }
  function howLong(agent) {
    var minutes = Math.floor((Date.now() - new Date(agent.since)) / 60000);
    return isNaN(minutes) ? '' : minutes >= 1 ? 'lleva ' + minutes + ' min' : 'acaba de empezar';
  }
  function paintAgents(list) {
    working = list;
    document.querySelectorAll('[data-agents]').forEach(function (ul) {
      if (ul.dataset.agents !== 'boxes') {
        ul.textContent = '';
        list.forEach(function (agent) {
          var li = el('li'), running = howLong(agent);
          li.textContent = agent.what + (running ? ' · ' + running : '');
          ul.appendChild(li);
        });
        return;
      }
      // En cajas: cada agente conserva la suya entre una vuelta y otra, para no borrar lo que se escribe.
      var have = {};
      [].slice.call(ul.children).forEach(function (li) { have[li.dataset.agent] = li; });
      list.forEach(function (agent) {
        var id = agent.id || agent.what, key = 'agent:' + id, li = have[key], start = new Date(agent.since);
        if (!li) {
          li = el('li'); li.dataset.agent = key; li.appendChild(el('b')); li.appendChild(el('span', 'when'));
          ul.appendChild(li);
          noteUI(li, key, { agent: { id: id, what: agent.what } });
        }
        delete have[key];
        li.classList.remove('ended');
        li.querySelector('b').textContent = agent.what;
        li.querySelector('.when').textContent = [isNaN(start) ? '' : 'Empezó a las ' + start.getHours() + ':' + pad(start.getMinutes()), howLong(agent),
          agent.last ? 'última señal hace ' + ago(agent.last) : ''].filter(Boolean).join(' · ');
      });
      // Terminó: su caja se quita, salvo que se le estuviera escribiendo.
      Object.keys(have).forEach(function (key) {
        var li = have[key];
        if (targets[key] && targets[key].area.value.trim()) {
          li.classList.add('ended'); li.querySelector('.when').textContent = 'Ha terminado. Lo que envíes se queda para la revisión.';
          return;
        }
        delete targets[key]; li.remove();
      });
    });
    countRunning(); paintNotes();
  }

  // ----- «Tareas» en pestañas: una parte cada vez. La dirección dice cuál (now.html#in-progress), así
  // que el botón de atrás funciona; un enlace a un punto abre la pestaña que lo contiene y baja hasta él.
  var tabs = [].slice.call(document.querySelectorAll('.tabs [data-tab]'));
  function showPart(fallback) {
    var hash = location.hash.slice(1), part = fallback || 'decide', target = null;
    if (tabs.some(function (a) { return a.dataset.tab === hash; })) part = hash;
    else if (hash && (target = document.getElementById(hash)) && target.closest('section[data-part]')) part = target.closest('section[data-part]').dataset.part;
    else target = null;
    document.querySelectorAll('section[data-part]').forEach(function (s) { s.hidden = s.dataset.part !== part; });
    tabs.forEach(function (a) {
      if (a.dataset.tab === part) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
    // Un enlace a algo por revisar lo abre, aunque espere detrás del botón o ya esté contestado.
    if (target && target.classList.contains('to-review')) {
      target.hidden = false; foldReview(target, false);
      if (target.hasAttribute('data-over')) target.closest('section').shorten(true);
    }
    if (target) target.scrollIntoView({ block: 'start' });
  }
  if (tabs.length) { window.addEventListener('hashchange', function () { showPart(); }); showPart(); }

  // Las listas de «Tareas» que van creciendo, también de diez en diez. Lo que está en marcha, lo que hay
  // que decidir y lo contestado sin recoger salen enteros.
  function shorten(section, selector) {
    var open = false, more = el('button', 'more'); more.type = 'button';
    function draw(all) {
      if (all === true) open = true;
      var rows = [].filter.call(section.querySelectorAll(selector), function (row) { return !row.hidden; }), extra = rows.length - LIMIT;
      rows.forEach(function (row, i) { row.toggleAttribute('data-over', extra > 2 && !open && i >= LIMIT); });
      more.hidden = extra <= 2;
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      more.textContent = open ? 'Ver sólo los 10 primeros' : 'Ver ' + extra + ' más';
    }
    more.addEventListener('click', function () { open = !open; draw(); if (!open) section.scrollIntoView({ block: 'start' }); });
    section.appendChild(more); draw(); section.shorten = draw;
  }
  document.querySelectorAll('section[data-part="decided"],section[data-part="parked"],section[data-part="done"],section[data-part="review"]').forEach(function (section) {
    shorten(section, '.plain-list:not(.waiting-session)>li,.done-table tbody tr,.to-review');
  });

  // Una captura más alta que ancha, encajada en el alto de las demás, no se lee: se le da ancho.
  function markTall(img) { if (img.naturalHeight > img.naturalWidth) img.closest('.zoom').classList.add('tall'); }
  document.querySelectorAll('.zoom img').forEach(function (img) { if (img.complete) markTall(img); else img.addEventListener('load', function () { markTall(img); }, { once: true }); });

  function look() {
    if (document.hidden) return;
    fetch('api/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
      showError(d.error);
      paintAgents(d.agents || []);
      // La página se compara con su propia huella, no con lo primero que diga el servidor: si los datos
      // cambian mientras se carga, lo primero que dice ya es lo nuevo, y se quedaría con lo viejo.
      if (!seen) seen = { build: document.documentElement.dataset.build || '', answers: d.answers, messages: d.messages };
      if (d.pages[page] !== seen.build) {
        seen.build = d.pages[page];
        if (forms.some(changed) || verdicts.some(writingVerdict)) warnChanged(); else return reload();
      }
      if (d.answers !== seen.answers) { seen.answers = d.answers; load(true).catch(function () {}); }
      if (d.messages !== seen.messages) { seen.messages = d.messages; loadNotes(); }
    }).catch(function () {});
  }
  setInterval(look, 2000); document.addEventListener('visibilitychange', look); look();
})();
