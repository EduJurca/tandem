// report.js — lo que hacen las páginas del reporte en el navegador. Va incrustado en cada una.
// Un solo guion para las cuatro: cada parte mira si su trozo de página existe.
(function () {
  'use strict';
  var page = document.documentElement.dataset.page;
  var API = 'api/answers';
  var saved = {};  // id → respuesta guardada en el servidor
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

  // ----- Vistas y filtros (sólo en «Pendientes»). Una vista es una pregunta de quien revisa; los
  // desplegables y el buscador la afinan. Todo se combina.
  var nav = document.querySelector('.filters');
  var search = document.getElementById('search');
  var state = { view: 'all', group: '', kind: '', status: '', text: '' };
  var cards = [].slice.call(document.querySelectorAll('.card'));
  var resolved = [].slice.call(document.querySelectorAll('.resolved'));
  var VIEWS = {
    all: function () { return true; },
    unanswered: function (c) { return c.hasAttribute('data-q') && !saved[c.id]; },
    answered: function (c) { return c.hasAttribute('data-q') && !!saved[c.id]; },
    review: function (c) { return c.classList.contains('needs-review'); },
    open: function (c) { return c.dataset.status === 'open'; },
    'no-shot': function (c) { return !c.classList.contains('has-shot'); },
    unchecked: function (c) { return c.dataset.kind === 'unchecked'; },
    resolved: function () { return false; }
  };
  // Sin mayúsculas ni tildes: «facturacion» encuentra «Facturación».
  function plain(text) { return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function textOf(el) {
    if (el.plainText === undefined) {
      el.plainText = plain([el.id.replace(/^r_/, ''), el.querySelector('.head').textContent, el.querySelector('h4').textContent, el.querySelector('dl').textContent].join(' '));
    }
    return el.plainText;
  }
  function passCommon(el) {
    return (!state.group || el.dataset.group === state.group) && (!state.kind || el.dataset.kind === state.kind)
      && (!state.text || textOf(el).indexOf(state.text) >= 0);
  }
  function showActive() {
    var chips = [];
    ['group', 'kind', 'status'].forEach(function (name) {
      var select = nav.querySelector('select[data-filter="' + name + '"]');
      select.classList.toggle('on', !!state[name]);
      if (state[name]) chips.push([name, select.options[select.selectedIndex].textContent.replace(/ \(\d+\)$/, '')]);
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
    document.getElementById('clear').hidden = !chips.length && state.view === 'all';
  }
  function paint() {
    if (!nav) return;
    var visible = 0, resVisible = 0;
    cards.forEach(function (c) {
      var ok = VIEWS[state.view](c) && (!state.status || c.dataset.status === state.status) && passCommon(c);
      c.hidden = !ok; if (ok) visible++;
    });
    // Las cajas de resueltos salen con todo a la vista o en su propia vista, y sin tipo ni estado
    // elegidos: esos dos hablan de lo que queda por hacer.
    resolved.forEach(function (r) {
      var ok = (state.view === 'all' || state.view === 'resolved') && !state.status && !state.kind && passCommon(r);
      r.hidden = !ok; if (ok) resVisible++;
    });
    // Al cambiar los filtros, cada apartado vuelve a enseñar sólo los primeros.
    var now = JSON.stringify(state);
    if (now !== painted) { painted = now; opened10 = {}; }
    document.querySelectorAll('main > section').forEach(trim);
    document.querySelectorAll('.group').forEach(function (g) {
      var n = g.querySelectorAll('.card:not([hidden])').length;
      g.hidden = n === 0; var s = g.querySelector('[data-n]'); if (s) s.textContent = '· ' + n;
      // Con un grupo elegido, su subtítulo sobra: ya lo dice el filtro.
      g.querySelector('h3').hidden = !!state.group;
      // Con todas sus tarjetas detrás del botón, el rótulo del grupo también espera.
      g.toggleAttribute('data-over', n > 0 && !g.querySelector('.card:not([hidden]):not([data-over])'));
    });
    document.querySelectorAll('main > section').forEach(function (s) {
      var n = s.querySelectorAll('.card:not([hidden]),.resolved:not([hidden])').length, count = s.querySelector('[data-sec-n]');
      s.hidden = n === 0; if (count) count.textContent = '· ' + n;
    });
    // Cuántas hay, no cuántas se ven: las que pasan de diez esperan detrás de su botón. Los resueltos
    // sólo se nombran cuando alguno pasa los filtros.
    function tally(n, total, one, many) { return (n === total ? n : n + ' de ' + total) + ' ' + (total === 1 ? one : many); }
    var text = [visible || !resVisible ? tally(visible, cards.length, 'pendiente', 'pendientes') : '',
      resVisible ? tally(resVisible, resolved.length, 'resuelto', 'resueltos') : ''].filter(Boolean).join(' y ');
    document.getElementById('count').textContent = text + '.';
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
  function setView(view) {
    state.view = view;
    // En «Resueltos» no hay tipo ni estado que valgan.
    if (view === 'resolved') ['kind', 'status'].forEach(function (name) { state[name] = ''; nav.querySelector('select[data-filter="' + name + '"]').value = ''; });
    nav.querySelectorAll('[data-view]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.view === view ? 'true' : 'false');
      if (b.dataset.view === view) b.hidden = false;
    });
    paint();
  }
  function setFilter(name, value) {
    state[name] = value;
    if (name === 'text') { if (!value) search.value = ''; } else nav.querySelector('select[data-filter="' + name + '"]').value = value;
    if (value && state.view === 'resolved' && (name === 'kind' || name === 'status')) setView('all'); else paint();
  }
  function clearFilters() {
    ['group', 'kind', 'status', 'text'].forEach(function (name) { state[name] = ''; });
    search.value = '';
    nav.querySelectorAll('select[data-filter]').forEach(function (select) { select.value = ''; });
    setView('all');
  }
  if (nav) {
    // Lo que miden las dos barras, para que un salto a una tarjeta no la deje debajo.
    var measure = function () {
      document.documentElement.style.setProperty('--nav-h', (nav.offsetHeight + document.querySelector('.menu').offsetHeight) + 'px');
    };
    if (window.ResizeObserver) new ResizeObserver(measure).observe(nav);
    measure();
    nav.querySelectorAll('[data-view]').forEach(function (b) {
      // Pulsar la vista marcada vuelve a «Todo».
      b.addEventListener('click', function () { setView(b.getAttribute('aria-pressed') === 'true' ? 'all' : b.dataset.view); });
    });
    nav.querySelectorAll('select[data-filter]').forEach(function (select) {
      select.addEventListener('change', function () { setFilter(select.dataset.filter, select.value); });
    });
    search.addEventListener('input', function () { state.text = plain(search.value.trim()); paint(); });
    document.getElementById('clear').addEventListener('click', clearFilters);
    document.getElementById('active').addEventListener('click', function (ev) {
      var chip = ev.target.closest('[data-clear]'); if (chip) setFilter(chip.dataset.clear, '');
    });
    // La tabla de arriba también filtra: un número es «ese grupo en ese estado».
    document.addEventListener('click', function (ev) {
      var cell = ev.target.closest('.cell'); if (!cell) return;
      var kind = cell.dataset.cellState || '';
      clearFilters();
      state.group = cell.dataset.cellGroup;
      nav.querySelector('select[data-filter="group"]').value = state.group;
      if (kind === 'resolved') setView('resolved'); else setFilter('status', kind);
      nav.scrollIntoView({ block: 'start' });
    });
    // Un enlace a una caja que los filtros tienen oculta los quita antes de saltar.
    document.addEventListener('click', function (ev) {
      var a = ev.target.closest('a[href^="#"]'); if (!a) return;
      var target = document.getElementById(a.getAttribute('href').slice(1));
      if (target && target.closest('[hidden]')) clearFilters();
      if (target) uncover(target);
    });
    document.getElementById('go-unanswered').addEventListener('click', function () {
      clearFilters(); setView('unanswered');
      var first = document.querySelector('.card[data-q]:not([hidden])');
      if (first) { foldCard(first, false); first.scrollIntoView({ block: 'start' }); }
    });
    paint();
  }

  // ----- Tarjetas y resueltos plegables: plegado, una línea con lo que lo identifica. Con más de diez,
  // salen plegados. Se recuerda por reporte sólo lo que se ha plegado o desplegado a mano.
  var foldables = [].slice.call(document.querySelectorAll('.card, .resolved'));
  var foldKey = 'report-folds:' + document.title, byHand = {}, foldAtFirst = foldables.length > LIMIT;
  try { byHand = JSON.parse(localStorage.getItem(foldKey)) || {}; } catch (_) { /* nada guardado */ }
  function foldCard(card, yes) {
    card.classList.toggle('folded', yes);
    card.querySelector('.fold').setAttribute('aria-expanded', yes ? 'false' : 'true');
  }
  function foldByHand(list, yes) {
    list.forEach(function (card) { foldCard(card, yes); byHand[card.id] = yes; });
    try { localStorage.setItem(foldKey, JSON.stringify(byHand)); } catch (_) { /* sin almacenamiento: no se recuerda */ }
  }
  // Llegar a una tarjeta por su enlace la despliega, y abre su apartado si esperaba detrás del botón.
  function reveal() {
    var target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    if (!target || foldables.indexOf(target) < 0) return;
    var moved = uncover(target);
    if (target.classList.contains('folded')) { foldCard(target, false); moved = true; }
    if (moved) target.scrollIntoView({ block: 'start' });
  }
  foldables.forEach(function (card) {
    if (card.id in byHand ? byHand[card.id] : foldAtFirst) foldCard(card, true);
    card.querySelector('.top').addEventListener('click', function (ev) {
      if (ev.target.closest('a')) return;
      foldByHand([card], !card.classList.contains('folded'));
    });
  });
  if (nav) {
    document.getElementById('fold-all').addEventListener('click', function () { foldByHand(foldables, true); });
    document.getElementById('unfold-all').addEventListener('click', function () { foldByHand(foldables, false); });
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
    setCount('unanswered', total - n); setCount('answered', n);
    setCount('review', document.querySelectorAll('.card.needs-review').length);
    // Lo de hoy que falta por contestar: en la barra y en el inicio.
    var missing = pointIds.filter(function (id) { return !saved[id]; });
    document.querySelectorAll('[data-unanswered]').forEach(function (s) { s.textContent = missing.length; });
    document.querySelectorAll('.menu .badge').forEach(function (s) { s.hidden = !missing.length; });
    document.querySelectorAll('[data-question]').forEach(function (li) { li.hidden = missing.indexOf(li.dataset.question) < 0; });
    document.querySelectorAll('[data-all-answered]').forEach(function (p) { p.hidden = missing.length > 0; });
    document.querySelectorAll('[data-question-list]').forEach(function (ul) { ul.hidden = !missing.length; });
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
      request('POST', API, { id: id, option: m ? Number(m.value) : null, text: text }).then(function (d) {
        saved[id] = d.answer; answeredHere[id] = true; fill(form); hideAnswered(); countAnswers(); paint();
      }).catch(function (err) { say(form, err.message || 'No se ha podido guardar.', 'bad'); });
    });
    form.querySelector('.remove').addEventListener('click', function () {
      request('DELETE', API + '?id=' + encodeURIComponent(id)).then(function () {
        delete saved[id]; fill(form); hideAnswered(); say(form, 'Respuesta quitada.', ''); countAnswers(); paint();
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
      change.addEventListener('click', function () { answeredHere[box.id] = true; hideAnswered(); });
      li.dataset.waiting = box.id;
      li.appendChild(tag); li.appendChild(title); li.appendChild(told); li.appendChild(change); list.appendChild(li);
    });
    list.hidden = !waiting.length;
    document.querySelectorAll('[data-nothing-decided]').forEach(function (p) { p.hidden = waiting.length > 0; });
    document.querySelectorAll('[data-decided-count]').forEach(function (s) { s.textContent = Number(s.dataset.lines) + waiting.length; });
  }
  // Lo guardado en otra pestaña se trae sin pisar lo que se está escribiendo aquí.
  function load(keepTouched) {
    var touched = keepTouched ? forms.filter(changed) : [];
    return request('GET', API).then(function (d) {
      saved = d.answers || {};
      forms.forEach(function (f) { if (touched.indexOf(f) < 0) fill(f); });
      hideAnswered(); countAnswers(); paint();
      // Al entrar sin decir a qué parte y sin nada que contestar, se abre «En marcha».
      if (!opened) { opened = true; if (tabs.length && !location.hash && !document.querySelector('section[data-part="decide"] .point:not([hidden])')) showPart('in-progress'); }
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

  // ----- Al día sin recargar a mano: cada 2 s pregunta al servidor si la página o las respuestas
  // han cambiado. Si cambió la página, recarga en el mismo sitio; con algo escrito sin guardar, avisa.
  var scrollKey = 'report-scroll-' + page, seen = null, notice = null;
  var y = sessionStorage.getItem(scrollKey);
  if (y !== null) { sessionStorage.removeItem(scrollKey); window.addEventListener('load', function () { window.scrollTo(0, +y); }); }
  function reload() { sessionStorage.setItem(scrollKey, String(window.scrollY)); location.reload(); }
  function warnChanged() {
    if (notice) return;
    notice = document.createElement('button'); notice.type = 'button'; notice.className = 'live-notice';
    notice.textContent = 'Hay cambios en la página. Guarda lo que estás escribiendo y pulsa aquí para verlos.';
    notice.addEventListener('click', reload); document.body.appendChild(notice);
  }
  function showError(message) {
    var p = document.getElementById('data-error');
    p.hidden = !message;
    p.textContent = message ? 'Los datos del reporte tienen un error y la página no se ha rehecho: ' + message : '';
  }
  // Los agentes que están trabajando, en cada lista [data-agents]: qué hace cada uno y cuánto lleva.
  // En «Tareas» cada uno va en su caja, con cuándo empezó y su última señal.
  function ago(iso) {
    var seconds = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 1000));
    return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min';
  }
  // ----- Notas a un agente (o sobre una línea escrita a mano), desde «Tareas › En marcha». La página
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
  // El número de la pestaña «En marcha»: lo escrito a mano, los agentes en vivo y las notas por revisar.
  function countRunning() {
    document.querySelectorAll('[data-nothing-running]').forEach(function (p) { p.hidden = working.length + waitingReview > 0; });
    document.querySelectorAll('[data-running-count]').forEach(function (s) { s.textContent = Number(s.dataset.lines) + working.length + waitingReview; });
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
          li.appendChild(el('b', '', 'Agente:')); li.appendChild(document.createTextNode(agent.what + (running ? ' · ' + running : '')));
          ul.appendChild(li);
        });
        ul.hidden = !list.length;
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
      ul.hidden = !ul.children.length;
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
    if (target) target.scrollIntoView({ block: 'start' });
  }
  if (tabs.length) { window.addEventListener('hashchange', function () { showPart(); }); showPart(); }

  // Las listas de «Tareas» que van creciendo, también de diez en diez. Lo que está en marcha, lo que hay
  // que decidir y lo contestado sin recoger salen enteros.
  function shorten(rows, section) {
    var extra = rows.length - LIMIT, open = false; if (extra <= 2) return;
    var more = el('button', 'more'); more.type = 'button';
    function draw() {
      rows.forEach(function (row, i) { row.toggleAttribute('data-over', !open && i >= LIMIT); });
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
      more.textContent = open ? 'Ver sólo los 10 primeros' : 'Ver ' + extra + ' más';
    }
    more.addEventListener('click', function () { open = !open; draw(); if (!open) section.scrollIntoView({ block: 'start' }); });
    section.appendChild(more); draw();
  }
  document.querySelectorAll('section[data-part="decided"],section[data-part="parked"],section[data-part="done"]').forEach(function (section) {
    shorten(section.querySelectorAll('.plain-list:not(.waiting-session)>li,.done-table tbody tr'), section);
  });

  function look() {
    if (document.hidden) return;
    fetch('api/state', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
      showError(d.error);
      paintAgents(d.agents || []);
      if (!seen) { seen = d; return; }
      if (d.pages[page] !== seen.pages[page]) {
        seen.pages[page] = d.pages[page];
        if (forms.some(changed)) warnChanged(); else return reload();
      }
      if (d.answers !== seen.answers) { seen.answers = d.answers; load(true).catch(function () {}); }
      if (d.messages !== seen.messages) { seen.messages = d.messages; loadNotes(); }
    }).catch(function () {});
  }
  setInterval(look, 2000); document.addEventListener('visibilitychange', look); look();
})();
