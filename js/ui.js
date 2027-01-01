/* Small DOM helpers shared by every tab. */
window.UI = (() => {
  // Read a position typed or pasted in any usual form: "31.7683, 35.2137" · "31.7683 N 35.2137 E" ·
  // "N 31.7683 E 35.2137" · 31°46'06"N 35°12'49"E · "31 46 06 N, 35 12 49 E". Returns {lat, lng} or null.
  function parseLatLng(text) {
    const s = String(text || '').trim().replace(/[\u2032\u2019]/g, "'").replace(/[\u2033\u201d]/g, '"').replace(/[°º]/g, ' ').toUpperCase();
    if (!s) return null;
    // degrees with a decimal point stand alone ("31.7683 35.2137" is two parts); whole degrees may be followed by
    // minutes and seconds ("31 46 06 N")
    const part = /(?:([NSEW])\s*)?(?:(-?\d+\.\d+)|(-?\d+)(?:\s+(\d+(?:\.\d+)?)['\s]*)?(?:\s*(\d+(?:\.\d+)?)"?)?)\s*([NSEW])?/g;
    const found = [];
    let m;
    while (found.length < 2 && (m = part.exec(s))) {
      if (!m[0].trim()) { part.lastIndex++; continue; }
      const letter = m[1] || m[6] || '', deg = m[2] != null ? m[2] : m[3];
      let v = Math.abs(+deg) + (m[4] ? +m[4] / 60 : 0) + (m[5] ? +m[5] / 3600 : 0);
      if (/^-/.test(deg) || letter === 'S' || letter === 'W') v = -v;
      found.push({ v, letter });
    }
    if (found.length !== 2) return null;
    let [a, b] = found;
    if (a.letter === 'E' || a.letter === 'W' || b.letter === 'N' || b.letter === 'S') [a, b] = [b, a]; // written east first
    const lat = a.v, lng = b.v;
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat: +lat.toFixed(5), lng: +lng.toFixed(5) };
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // h('div', {class:'x', onclick: fn, dataset:{id:1}}, child, child...)
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'value') el.value = v;
        else if (k === 'checked' || k === 'selected' || k === 'disabled') el[k] = !!v;
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  function toast(msg, kind = '') {
    const host = document.getElementById('toast-host');
    const el = h('div', { class: 'toast ' + kind }, msg);
    host.append(el);
    setTimeout(() => el.remove(), kind === 'error' ? 5000 : 2500);
  }

  // Plain text -> safe HTML with line breaks and clickable URLs.
  function textToHTML(s) {
    if (!s) return '';
    return esc(s)
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
      .replace(/\n/g, '<br>');
  }

  // Turn flat field keys ("Born", "Born/Date", "Born/Place") into an ordered tree.
  // Returns [{ key, name, hasValue, children: [...] }]. Parents missing from `fields` are created without a value.
  function fieldTree(fields) {
    const roots = [], byKey = new Map();
    const ensure = key => {
      if (byKey.has(key)) return byKey.get(key);
      const i = key.lastIndexOf('/');
      const node = { key, name: i >= 0 ? key.slice(i + 1) : key, hasValue: false, children: [] };
      byKey.set(key, node);
      if (i >= 0) ensure(key.slice(0, i)).children.push(node); else roots.push(node);
      return node;
    };
    Object.keys(fields || {}).forEach(k => { ensure(k).hasValue = true; });
    return roots;
  }

  function select(options, value, attrs = {}) {
    const sel = h('select', attrs);
    for (const [v, label] of options) sel.append(h('option', { value: v, selected: v === value }, label));
    return sel;
  }

  // Dropdown of sources with a "+ New source…" entry. onChange(sourceId|null) fires after any change.
  function sourceSelect({ value = null, onChange, attrs = {}, noneLabel = '— no source —' } = {}) {
    const opts = [['', noneLabel], ...Store.sources().map(s => [s.id, Store.sourceLabel(s.id)]), ['__new', '+ New source…']];
    const sel = select(opts, value || '', attrs);
    sel.addEventListener('change', () => {
      if (sel.value === '__new') {
        sel.value = value || '';
        promptNewSource(s => {
          sel.insertBefore(h('option', { value: s.id }, Store.sourceLabel(s.id)), sel.lastElementChild);
          sel.value = s.id; value = s.id;
          onChange && onChange(value);
        });
        return;
      }
      value = sel.value || null;
      onChange && onChange(value);
    });
    return sel;
  }
  // New-source dialog. For a book, type the ISBN and press Look up: title, author, year and publisher are
  // filled in (and stay editable). onDone(source) fires after Save.
  function promptNewSource(onDone) {
    const inp = (ph, attrs = {}) => h('input', Object.assign({ type: 'text', placeholder: ph }, attrs));
    const isbn = inp('ISBN, e.g. 978-0-19-528881-0', { inputmode: 'numeric', autocomplete: 'off' });
    const title = inp('Title of the source (book, document, website, witness…)');
    const author = inp('Author (optional)');
    const year = inp('Year (optional)', { style: { maxWidth: '110px' } });
    const where = inp('Publisher, URL, library or archive (optional)');
    const status = h('span', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } });
    const lookupBtn = h('button', { class: 'small', type: 'button', title: 'Fill the details from the ISBN (needs an internet connection)' }, '🔍 Look up');
    const rowOf = (label, el) => h('label', { class: 'field-row' }, h('span', { class: 'field-label' }, label), el);
    async function lookup() {
      if (!isbn.value.trim()) { isbn.focus(); return; }
      lookupBtn.disabled = true; status.textContent = 'Looking up…';
      try {
        const hit = await Isbn.lookup(isbn.value);
        if (!hit) { status.textContent = 'No book found with that ISBN. Type the details by hand.'; return; }
        title.value = hit.title; author.value = hit.author; year.value = hit.year; where.value = hit.where; isbn.value = hit.isbn;
        status.textContent = `Filled from ${hit.from}. Check it, then Save.`;
      } catch (e) { status.textContent = e.message; }
      finally { lookupBtn.disabled = false; }
    }
    lookupBtn.addEventListener('click', lookup);
    isbn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookup(); } });
    const save = () => {
      if (!title.value.trim()) { title.focus(); toast('A source needs a title', 'error'); return; }
      const s = Store.addSource({ title: title.value.trim(), author: author.value.trim(), year: year.value.trim(), where: where.value.trim(), isbn: Isbn.clean(isbn.value) });
      m.close(); onDone && onDone(s);
    };
    const body = h('div', { class: 'source-dialog' },
      rowOf('ISBN', h('div', { class: 'row' }, isbn, lookupBtn)),
      h('p', { class: 'hint' }, 'For a book, type the number from the back cover (10 or 13 digits) and press Look up: the title, author, year and publisher are filled in from Open Library or Google Books. Anything else (a Bible passage, a website, a witness) is typed by hand.'),
      rowOf('Title', title), rowOf('Author', author), rowOf('Year', year), rowOf('Where', where),
      h('div', { class: 'row', style: { marginTop: '10px' } }, status, h('span', { class: 'spacer' }), h('button', { class: 'primary', type: 'button', onclick: save }, 'Save')));
    body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target !== isbn && e.target.tagName === 'INPUT') { e.preventDefault(); save(); } });
    const m = modal({ title: 'New source', body, width: '520px' });
    setTimeout(() => isbn.focus(), 0);
  }
  // Grading: Reliability belongs to a source, Confidence is the user's own grade on a fact.
  const RELIABILITY_LABELS = { high: 'Highly Reliable', reliable: 'Reliable', questionable: 'Questionable', unreliable: 'Unreliable' };
  const CONFIDENCE_LABELS = { high: 'High Confidence', reasonable: 'Reasonable Confidence', low: 'Low Confidence', none: 'No Confidence' };
  const CONFIDENCE_GLYPH = { high: '✓✓', reasonable: '✓', low: '?', none: '✗' };
  function reliabilitySelect(value, onChange) {
    const sel = select([['', '— ungraded —'], ...Object.entries(RELIABILITY_LABELS)], value || '', { title: 'Reliability of this source' });
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }
  function confidenceSelect(value, onChange, attrs = {}) {
    const sel = select([['', '— ungraded —'], ...Object.entries(CONFIDENCE_LABELS).map(([k, v]) => [k, `${CONFIDENCE_GLYPH[k]} ${v}`])], value || '', Object.assign({ title: 'Your confidence in this fact (never derived from the source)' }, attrs));
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }
  // Small badge: ✓✓ / ✓ / ? / ✗ in its colour; nothing when ungraded.
  function gradeBadgeHTML(conf, reason) {
    if (!conf || !CONFIDENCE_GLYPH[conf]) return '';
    return `<span class="grade-badge grade-${esc(conf)}" title="${esc(CONFIDENCE_LABELS[conf])}${reason ? ': ' + esc(reason) : ''}">${CONFIDENCE_GLYPH[conf]}</span>`;
  }
  function reliabilityHTML(rel) {
    if (!rel || !RELIABILITY_LABELS[rel]) return '';
    return `<span class="rel-grade rel-${esc(rel)}" title="Source reliability">${esc(RELIABILITY_LABELS[rel])}</span>`;
  }
  function citeHTML(sourceId, page) {
    if (!sourceId) return '';
    const s = Store.source(sourceId);
    if (!s) return '';
    return `<span class="cite" title="${esc([s.author, s.title, s.year, s.where].filter(Boolean).join(' · '))}${s.reliability ? ' · ' + esc(RELIABILITY_LABELS[s.reliability]) : ''}">📖 ${esc(s.title)}${page ? ', ' + esc(page) : ''}</span>${reliabilityHTML(s.reliability)}`;
  }

  // Describe a link from the point of view of marker `me`.
  function tieHTML(link, meId) {
    const type = Store.linkType(link.typeId);
    const isFrom = link.fromId === meId;
    const other = Store.marker(isFrom ? link.toId : link.fromId);
    if (!other) return '';
    const otherWord = isFrom ? link.toRole : link.fromRole; // derived sibling ties carry brother/sister words
    const tname = otherWord ? otherWord.charAt(0).toUpperCase() + otherWord.slice(1) : (type ? type.name : 'Link');
    const color = type ? type.color : '#999';
    let arrow = '';
    if (type && type.directed) arrow = isFrom ? '→ ' : '← ';
    const myRole = otherWord ? '' : (type ? (isFrom ? type.fromLabel : type.toLabel) : '');
    const otherRole = otherWord ? '' : (type ? (isFrom ? type.toLabel : type.fromLabel) : '');
    let dates = '';
    if (link.start || link.end) dates = ` <span class="muted">(${esc(link.startWhen || Dates.formatInput(link.start))}${link.end ? ' – ' + esc(link.endWhen || Dates.formatInput(link.end)) : (link.start ? ' →' : '')})</span>`;
    const label = link.label ? ` <span class="muted">· ${esc(link.label)}</span>` : '';
    const cite = link.sourceId ? ` ${citeHTML(link.sourceId, link.page)}` : '';
    const note = (link.note ? `<div class="muted" style="font-size:calc(11px * var(--fs))">${textToHTML(link.note)}${link.derived ? ' · follows from the Parent of ties' : ''}</div>` : '') + (cite ? `<div style="font-size:calc(11px * var(--fs))">${cite}</div>` : '');
    return `<li class="tie-row"><span class="swatch sm" style="background:${esc(color)};vertical-align:middle"></span> `
      + `<strong>${esc(tname)}</strong> ${arrow}<a class="mlink" data-action="goto-marker" data-id="${esc(other.id)}">${esc(Store.displayName(other))}</a>`
      + (otherRole ? ` <span class="muted">(${esc(otherRole)})</span>` : '')
      + (myRole && !otherRole ? ` <span class="muted">(you: ${esc(myRole)})</span>` : '')
      + dates + label + note + '</li>';
  }

  // Full information block for a marker (used in map popups and the info panels).
  // Full information block for a marker (used in map bubbles and the info panels).
  function markerInfoHTML(m, t, opts = {}) {
    const cat = Store.category(m.categoryId);
    const color = Store.displayColor(m), icon = Store.displayIcon(m);
    const kindName = { pin: 'Point', area: 'Area', path: 'Route' }[m.kind] || m.kind;
    const badge = slot => (window.Relations ? Relations.badgesHTML({ kind: 'marker', id: m.id, slot }) : '');
    const profile = m.photoId && Store.photo(m.photoId) && Photos.url(m.photoId)
      ? `<img class="info-photo" src="${esc(Photos.thumb(m.photoId))}" alt="${esc(Store.photo(m.photoId).title)}" title="${esc(Store.photo(m.photoId).title)}" data-action="view-photo" data-photo="${esc(m.photoId)}">` : '';
    // data-mid lets a tapped name know which marker's panel it was in (for the Back button)
    let out = `<div class="info" data-mid="${esc(m.id)}">${window.App && App.backHTML ? App.backHTML(m.id) : ''}${profile}<div class="info-head"><span class="swatch" style="background:${esc(color)}">${esc(icon)}</span>`
      + `<div><div class="info-name">${esc(Store.nameLine(m, t))}${Store.tagOf(m) ? ` <span class="info-tag">(${esc(Store.tagOf(m))})</span>` : ''}</div><div class="info-cat">${esc(cat ? cat.name : 'Uncategorised')} · ${kindName}</div></div></div>`;
    if (m.summary) out += `<div class="info-summary">${esc(m.summary)}</div>`;

    const rows = []; // [label, html, depth]
    const span = [];
    if (m.start) span.push(`${esc(m.startLabel || 'Begins')} ${esc(m.startKnown === false && m.startWhen ? m.startWhen : Dates.formatRange(m.start, m.startMin, m.startMax))}`);
    if (m.end) span.push(`${esc(m.endLabel || 'Ends')} ${esc(m.endKnown === false && m.endWhen ? m.endWhen : Dates.formatRange(m.end, m.endMin, m.endMax))}`);
    const viaSaid = id => { const g = id && Store.marker(id); return g ? ` <span class="muted">(as a member of ${esc(Store.displayName(g))})</span>` : ''; }; // 20.2: begun / ended by a fact of the group
    if (m.start && m.startVia) span[0] += viaSaid(m.startVia);
    if (m.end && m.endVia) span[span.length - 1] += viaSaid(m.endVia);
    if (span.length) rows.push(['Span', span.join(' · '), 0]);
    const pos = Store.positionAt(m, t);
    if (pos && Store.hasLocation(pos)) {
      let where = pos.label || (pos.atMarkerId ? (Store.marker(pos.atMarkerId) || {}).name : '') || (pos.coords ? `${pos.coords.length} points` : `${(+pos.lat).toFixed(3)}, ${(+pos.lng).toFixed(3)}`);
      if (pos.atMarkerId) where = 'at / in ' + where;
      if (pos.date) where += ` <span class="muted">(${pos.when && (pos.dateKnown === false || (pos.dateMin && pos.dateMax && pos.dateMin !== pos.dateMax)) ? 'from ' + esc(pos.when) : 'since ' + esc(Dates.formatInput(pos.date))})</span>`;
      if (pos.journeyOf) { const o = pos.sharedFrom ? Store.marker(pos.sharedFrom) : null; where += ` <span class="muted">· ${pos.journeyEnd ? 'the end of' : pos.journeyStart ? 'the start of' : pos.journeyStop ? 'a stop in' : 'on the way in'} the ${esc(pos.factLabel)} fact${o ? ' on ' + esc(o.name) : ''}</span>`; }
      if (pos.viaGroup) { const g = Store.marker(pos.viaGroup); if (g) where += ` <span class="muted">· with ${esc(Store.displayName(g))}, as a member</span>`; } // 20.1: the place comes from the group
      if (pos.unsure) where += ' <span class="muted">· ⚠ one of two places at this time</span>'; // 20.3
      rows.push([t == null ? 'Latest location' : 'Location', where, 0]);
    } else if (m.moves.length && t != null) {
      rows.push(['Location', '<span class="muted">not on the map at this time</span>', 0]);
    }
    const walk = (node, depth) => {
      const v = (m.fields || {})[node.key];
      const filled = v !== '' && v != null;
      const kidsFilled = node.children.some(function any(c) { const cv = (m.fields || {})[c.key]; return (cv !== '' && cv != null) || c.children.some(any); });
      if (!filled && !kidsFilled) return;
      const fs = (m.fieldSources || {})[node.key], fg = (m.fieldGrades || {})[node.key];
      rows.push([node.name, (filled ? textToHTML(v) : '') + (fg && fg.confidence ? ' ' + gradeBadgeHTML(fg.confidence, fg.reason) : '') + (fs && fs.sourceId ? ' ' + citeHTML(fs.sourceId, fs.page) : ''), depth]);
      node.children.forEach(c => walk(c, depth + 1));
    };
    fieldTree(m.fields).forEach(n => walk(n, 0));
    if (rows.length) out += '<dl>' + rows.map(([k, v, depth]) => `<dt${depth ? ` style="padding-left:${depth * 12}px"` : ''}>${depth ? '↳ ' : ''}${esc(k)}</dt><dd>${v}</dd>`).join('') + '</dl>';
    if (m.tags && m.tags.length) out += '<div>' + m.tags.map(tg => `<span class="tag">${esc(tg)}</span>`).join('') + '</div>';

    out += whereListHTML(m, t);

    // facts, in date order (undated last); mirrored facts from other markers (Son: Isaac, Husband: Abraham) sort in with them
    const own = (m.facts || []).map((f, i) => { const d = Facts.when(f).date; return { f, i, d: d ? Dates.toDays(d) : null }; }); // a fact known only by its window sorts at the middle of it
    const mirrored = (m.mirrors || []).map((mi, i) => ({ mi, i: own.length + i, d: mi.date ? Dates.toDays(mi.date) : null }));
    const facts = [...own, ...mirrored].sort((a, b) => (a.d == null && b.d == null) ? a.i - b.i : a.d == null ? 1 : b.d == null ? -1 : a.d - b.d);
    if (facts.length) out += `<h4>Facts (${facts.length})</h4><ul class="fact-list">` + facts.map(x => x.f ? factLineHTML(m, x.f, badge) : mirrorLineHTML(x.mi)).join('') + '</ul>';
    const mirroredFacts = new Set((m.mirrors || []).map(mi => mi.factId));
    const mentions = Store.mentionsOf(m.id).filter(x => !mirroredFacts.has(x.fact.id));
    if (mentions.length) {
      out += `<h4>Mentioned in (${mentions.length})</h4><ul class="fact-list">` + mentions.map(x => {
        const how = x.roles.length ? `as ${esc(x.roles.join(', '))}` : x.asPlace ? 'as the place' : x.asStart ? 'as where it starts' : x.asEnd ? 'as where it ends' : x.asStop ? 'as a stop on the way' : x.asPass ? 'as a place it passes' : x.asExcept ? 'left out of it by its Except box' : 'as a part of the journey entered on this marker';
        return `<li><a class="mlink" data-action="goto-marker" data-id="${esc(x.marker.id)}">${esc(x.marker.name)}</a> · ${esc(Store.factTitle(x.fact))}${x.fact.date ? ` <span class="muted">${esc(Dates.formatInput(x.fact.date))}</span>` : ''} <span class="muted">(${how})</span></li>`;
      }).join('') + '</ul>';
    }
    if (m.description) out += `<h4>Notes</h4><div class="desc">${textToHTML(m.description)}</div>`;
    const gallery = (m.photoIds || []).map(pid => Store.photo(pid)).filter(p => p && Photos.thumb(p.id));
    if (gallery.length) out += `<h4>Images (${gallery.length})</h4><div class="info-gallery">` + gallery.map(p => `<img src="${esc(Photos.thumb(p.id))}" alt="${esc(p.title)}" title="${esc(p.title)}" data-action="view-photo" data-photo="${esc(p.id)}">`).join('') + '</div>';

    const rels = window.Relations ? Store.relationsFor(m.id) : [];
    if (rels.length) out += `<h4>Time gaps (${rels.length})</h4><ul>` + rels.map(r =>
      `<li${r.status === 'overruled' ? ' class="muted"' : ''}>⛓ ${esc(Relations.describeRelation(r))}${r.status === 'overruled' ? ' <em>(overruled)</em>' : ''}${gradeBadgeHTML(r.confidence, r.reason)}${r.sourceId ? ' ' + citeHTML(r.sourceId, r.page) : ''}${r.note ? ` <span class="muted">– ${esc(r.note)}</span>` : ''}</li>`).join('') + '</ul>';

    const cites = (m.citations || []).filter(c => c.sourceId && Store.source(c.sourceId));
    const catSrc = cat && cat.sourceId && Store.source(cat.sourceId) ? cat.sourceId : null;
    if (cites.length || catSrc || m.sources) {
      out += '<h4>Sources</h4>';
      if (cites.length || catSrc) {
        out += '<ul>' + cites.map(c => `<li>${citeHTML(c.sourceId, c.page)}${c.note ? ` <span class="muted">– ${esc(c.note)}</span>` : ''}</li>`).join('');
        if (catSrc && !cites.some(c => c.sourceId === catSrc)) out += `<li>${citeHTML(catSrc, '')} <span class="muted">(default for ${esc(cat.name)})</span></li>`;
        out += '</ul>';
      }
      if (m.sources) out += `<div class="desc muted">${textToHTML(m.sources)}</div>`;
    }

    if (!opts.noActions) {
      out += `<div class="info-actions"><button data-action="edit" data-id="${esc(m.id)}">✏️ Edit</button>`
        + (m.kind === 'area' && t != null ? `<button data-action="change-border" data-id="${esc(m.id)}" title="Copy the border in force at the slider's date into a new dated border and drag only the corners that moved">✥ Change border here</button>` : '')
        + `<button data-action="locate" data-id="${esc(m.id)}">🗺️ Map</button>`
        + `<button data-action="network" data-id="${esc(m.id)}">🕸️ Network</button>`
        + `<button data-action="ties" data-id="${esc(m.id)}">🔗 Ties</button>`
        + (['Parent of', 'Spouse of'].some(n => { const ids = Store.tieIds(n); return Store.linksOf(m.id).some(l => ids.has(l.typeId)); }) ? `<button data-action="family" data-id="${esc(m.id)}">🌳 Family</button>` : '')
        + ((m.facts || []).length || (m.mirrors || []).length ? `<button data-action="timeline" data-id="${esc(m.id)}" title="Add this marker to the Timeline tab">🕒 Timeline</button><button data-action="gantt" data-id="${esc(m.id)}" title="Add this marker to the Gantt tab">📊 Gantt</button>` : '')
        + '</div>';
    }
    return out + '</div>';
  }
  // "Where and when" (23.4): every place a pin is, in order, with from and until in words and the length of the
  // stay where both ends are known dates. It reads the derived moves, so a place given by a journey (its start,
  // the way, a stop, its end) is listed like a place from the marker's own fact. A place lasts until its own
  // until date, else until the next dated place, else until the marker ends: the rule the map draws by.
  function stayLength(a, b, about) {
    const d1 = Dates.toDays(a), d2 = Dates.toDays(b);
    if (d1 == null || d2 == null || d2 < d1) return '';
    const days = d2 - d1, y = Math.floor(days / 365.2425), rest = days - y * 365.2425, mo = Math.floor(rest / 30.44), d = Math.round(rest - mo * 30.44);
    const n = (v, w) => (v ? `${v} ${w}${v === 1 ? '' : 's'}` : '');
    const words = y >= 5 ? n(y, 'year') : y ? [n(y, 'year'), n(mo, 'month')].filter(Boolean).join(' ') : mo ? [n(mo, 'month'), n(d, 'day')].filter(Boolean).join(' ') : days ? n(days, 'day') : '';
    return words ? (about ? 'about ' : '') + words : '';
  }
  // whereItems returns the lines (opts.plain: names as plain words, for the editor, where a tap must not leave the form).
  // whereRows is the same list as data (the Gantt tab draws it as bars): for each place its move, and where the
  // stay begins and ends: { mv, ends, fromStart, start, startMin, startMax, startKnown, startSaid, end, endMin,
  // endMax, endKnown, endSaid, endBy ('own' | 'next' | 'life'), len }.
  function whereRows(m) {
    if (!m || m.kind !== 'pin') return [];
    const moves = Store.sortedMoves(m).filter(Store.hasLocation);
    if (!moves.length || (moves.length < 2 && !moves[0].date && !moves[0].dateEnd && !moves[0].journeyOf && !moves[0].viaGroup)) return []; // one place with nothing to say about when
    const ranged = (a, b) => !!(a && b && a !== b);
    return moves.map((mv, i) => {
      const r = { mv, ends: !!mv.ends, fromStart: false, start: '', startMin: '', startMax: '', startKnown: false, startSaid: '', end: '', endMin: '', endMax: '', endKnown: false, endSaid: '', endBy: '', len: '' };
      let about = false;
      // from
      if (mv.date) { r.start = mv.date; r.startMin = mv.dateMin || ''; r.startMax = mv.dateMax || ''; r.startKnown = mv.dateKnown !== false; r.startSaid = mv.when || Dates.formatInput(mv.date); about = ranged(mv.dateMin, mv.dateMax); }
      else { r.fromStart = true; if (m.start) { r.start = m.start; r.startMin = m.startMin || ''; r.startMax = m.startMax || ''; r.startKnown = m.startKnown !== false; r.startSaid = m.startWhen || Dates.formatInput(m.start); about = ranged(m.startMin, m.startMax); } }
      // until: its own until date, else the next dated place, else the marker's end
      const next = moves.slice(i + 1).find(x => x.date && (!x.track || !mv.track || x.track === mv.track)); // (20.3: not the place it is in conflict with)
      if (mv.dateEnd) { r.endBy = 'own'; r.end = mv.dateEnd; r.endMin = mv.dateEndMin || ''; r.endMax = mv.dateEndMax || ''; r.endKnown = mv.dateEndKnown !== false; r.endSaid = mv.whenEnd || Dates.formatInput(mv.dateEnd); about = about || ranged(mv.dateEndMin, mv.dateEndMax); }
      else if (next) { r.endBy = 'next'; r.end = next.date; r.endMin = next.dateMin || ''; r.endMax = next.dateMax || ''; r.endKnown = next.dateKnown !== false; r.endSaid = next.when || Dates.formatInput(next.date); about = about || ranged(next.dateMin, next.dateMax); }
      else if (m.end) { r.endBy = 'life'; r.end = m.end; r.endMin = m.endMin || ''; r.endMax = m.endMax || ''; r.endKnown = m.endKnown !== false; r.endSaid = m.endWhen || Dates.formatInput(m.end); about = about || ranged(m.endMin, m.endMax); }
      if (!r.ends && r.start && r.end && r.startKnown && r.endKnown) r.len = stayLength(r.start, r.end, about);
      return r;
    });
  }
  function whereItems(m, t, opts = {}) {
    const rows = whereRows(m);
    if (!rows.length) return [];
    const now = t == null ? null : Store.positionAt(m, t);
    const link = o => (opts.plain ? `<strong>${esc(Store.displayName(o))}</strong>` : `<a class="mlink" data-action="goto-marker" data-id="${esc(o.id)}">${esc(Store.displayName(o))}</a>`);
    const low = s => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
    const items = rows.map(r => {
      const mv = r.mv;
      const at = mv.atMarkerId && Store.marker(mv.atMarkerId), owner = mv.sharedFrom && Store.marker(mv.sharedFrom);
      let place;
      if (at) place = link(at);
      else if (mv.coords && mv.coords.length) place = 'on the way' + (mv.label ? ` (${esc(mv.label)})` : owner ? ` (${link(owner)})` : '');
      else place = mv.label ? esc(mv.label) : `${(+mv.lat).toFixed(2)}, ${(+mv.lng).toFixed(2)}`;
      const grp = mv.viaGroup && Store.marker(mv.viaGroup); // 20.1: a place of the group this marker is a member of
      const fact = mv.journeyOf || owner ? (mv.factLabel ? `the ${esc(mv.factLabel)} fact${owner && owner !== grp ? ' on ' + link(owner) : ''}` : '') : esc(mv.factLabel || ''); // which fact puts them there
      const src = grp ? (at === grp ? 'as a member' : `with ${link(grp)}, as a member${fact ? ' · ' + fact : ''}`) : fact;
      // the place where the marker ends (died at Haran) is not a stay: it is said as what it is
      if (mv.ends) return `<li><strong>${place}</strong> · ${esc(low(mv.factLabel || 'ended'))} here${mv.when ? ' · ' + esc(mv.when) : ''}</li>`;
      const from = r.fromStart ? 'from the beginning' : 'from ' + esc(r.startSaid);
      const until = r.endBy === 'life' ? `until ${esc(low(m.endLabel || 'the end'))} (${esc(r.endSaid)})` : r.end ? 'until ' + esc(r.endSaid) : '';
      const len = r.len;
      return `<li><strong>${place}</strong> · ${from}${until ? ' · ' + until : ''}${len ? ` · <strong>${esc(len)}</strong>` : ''}${src ? ` <span class="muted">· ${src}</span>` : ''}${mv.unsure ? ' <span class="muted">· ⚠ one of two places at this time: see ⚠ conflicts in the top bar</span>' : ''}${now && now.id === mv.id ? ' <span class="muted">· here at the slider\'s date</span>' : ''}</li>`;
    });
    return items;
  }
  function whereListHTML(m, t) {
    const items = whereItems(m, t);
    return items.length ? `<h4>Where and when (${items.length})</h4><ul class="fact-list">${items.join('')}</ul>` : '';
  }

  // One fact as a bubble line: "4004 BC · Born · Eden · Father: Adam, Mother: Eve – note 📖 source"
  function factWhenHTML(m, f) {
    const t = Store.factType(f.typeId);
    const label = Facts.whenLabel(Facts.when(f), !!(t && t.hasEnd)); // the date, or its window when no date is known
    if (label) return esc(label);
    if ((m.undetermined || []).includes('fact:' + f.id)) return '<span class="muted">undeterminable</span>';
    return '';
  }
  const mirrorWhenHTML = mi => (mi.when != null ? esc(mi.when) : (mi.date ? esc(Dates.formatRange(mi.date, mi.dateMin, mi.dateMax)) + (mi.dateEnd ? ' – ' + esc(Dates.formatRange(mi.dateEnd, mi.dateEndMin, mi.dateEndMax)) : '') : ''));
  // opts.noDate leaves the date out and opts.bare leaves the <li> off (the Timeline tab shows the date beside the card)
  function factLineHTML(m, f, badge, opts = {}) {
    const t = Store.factType(f.typeId);
    const bits = [];
    const when = opts.noDate ? '' : factWhenHTML(m, f);
    const b = badge ? badge('fact:' + f.id) + (t && t.hasEnd && f.dateEnd ? badge('fact:' + f.id + ':end') : '') : '';
    const title = `<strong>${esc(f.label || (t ? t.name : 'Fact'))}</strong>`;
    let where = '';
    if (f.where && f.where.kind === 'marker') { const o = Store.marker(f.where.markerId); if (o) where = `at <a class="mlink" data-action="goto-marker" data-id="${esc(o.id)}">${esc(Store.displayName(o))}</a>`; }
    else if (f.placeLabel) where = esc(f.placeLabel);
    else if (f.where && f.where.kind === 'point') where = `${(+f.where.lat).toFixed(2)}, ${(+f.where.lng).toFixed(2)}`;
    else if (f.where && f.where.coords) where = `${f.where.coords.length}-point ${f.where.kind}`;
    const who = (f.participants || []).map(p => { const o = Store.marker(p.markerId); const r = t && t.roles.find(x => x.id === p.roleId); const part = t && t.journey ? partText(f.stops, p) : ''; return o ? `${esc(r ? r.name : 'with')}: <a class="mlink" data-action="goto-marker" data-id="${esc(o.id)}">${esc(Store.displayName(o))}</a>${part ? ` (${esc(part)})` : ''}` : ''; }).filter(Boolean).join(', ');
    const details = Object.entries(f.details || {}).filter(([, v]) => v).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ');
    if (when) bits.push(when + b); else if (b) bits.push(b);
    bits.push(title);
    if (where) bits.push(where);
    const trip = t && t.journey ? journeyText(f, true) : '';
    if (trip) bits.push(trip);
    if (who) bits.push(who);
    if (details) bits.push(`<span class="muted">${details}</span>`);
    let line = bits.join(' · ');
    if (f.confidence) line += ' ' + gradeBadgeHTML(f.confidence, f.reason);
    if (f.note) line += ` <span class="muted">– ${esc(f.note)}</span>`;
    if (f.sourceId) line += ' ' + citeHTML(f.sourceId, f.page);
    if (f.confidence && f.reason) line += `<div class="grade-reason">${esc(CONFIDENCE_LABELS[f.confidence])}: ${textToHTML(f.reason)}</div>`;
    return opts.bare ? line : `<li>${line}</li>`;
  }

  // "joins at Haran, leaves at Bethel": the part of a journey one traveller makes (p.joinAt / p.leaveAt name stops);
  // '' when they make all of it.
  function partText(stops, p) {
    const nm = id => { const s = id && (stops || []).find(x => x.id === id && x.kind === 'stop'); return s ? Store.stopName(s) : ''; };
    const a = nm(p.joinAt), b = nm(p.leaveAt);
    return [a ? 'joins at ' + a : '', b ? 'leaves at ' + b : ''].filter(Boolean).join(', ');
  }
  // "from Ur to Haran": the Starts at / Ends at of a journey fact, as plain words or (html) with links. With places
  // along the way: "from Ur, by way of Carchemish, stopping at Haran (1921 BC – 1920 BC), to Shechem". `j` is the
  // fact or its mirror: { startAt, endAt, stops }.
  function journeyText(j, html) {
    const link = o => (html ? `<a class="mlink" data-action="goto-marker" data-id="${esc(o.id)}">${esc(Store.displayName(o))}</a>` : Store.displayName(o));
    const nm = id => { const o = id && Store.marker(id); return o ? link(o) : ''; };
    const e = s => (html ? esc(s) : s);
    const a = nm(j.startAt), b = nm(j.endAt);
    const mid = (j.stops || []).map(s => {
      const o = s.at.kind === 'marker' ? Store.marker(s.at.markerId) : null;
      const name = o ? link(o) : s.at.kind === 'point' ? e(Store.stopName(s)) : '';
      if (!name) return '';
      if (s.kind === 'pass') return 'by way of ' + name;
      const w = Facts.whenLabel(Facts.when(s), true);
      return 'stopping at ' + name + (w ? ` (${e(w)})` : '');
    }).filter(Boolean);
    const trip = [a ? 'from ' + a : '', ...mid, b ? 'to ' + b : ''].filter(Boolean).join(mid.length ? ', ' : ' ');
    // a short journey that is part of a longer one says so
    const up = j.partOf && Store.marker(j.partOf.markerId), uf = up && (up.facts || []).find(x => x.id === j.partOf.factId);
    const ut = uf && Store.factType(uf.typeId);
    return [trip, uf ? `part of the ${e(uf.label || (ut ? ut.name : 'journey'))} fact on ${link(up)}` : ''].filter(Boolean).join(', ');
  }

  // One mirrored fact: "1 Jan 1901 BC · Born · Son: Isaac · Beersheba · from Isaac's Born fact".
  function mirrorLineHTML(mi, opts = {}) {
    const o = Store.marker(mi.markerId); if (!o) return '';
    const bits = [];
    if (mi.date && !opts.noDate) bits.push(mirrorWhenHTML(mi));
    bits.push(`<strong>${esc(mi.factTitle)}</strong>`);
    bits.push(`<strong>${esc(mi.word)}</strong>: <a class="mlink" data-action="goto-marker" data-id="${esc(o.id)}">${esc(Store.displayName(o))}</a>`);
    if (mi.place) bits.push(esc(mi.place));
    const trip = journeyText(mi, true);
    if (trip) bits.push(trip);
    const part = partText(mi.stops, mi); // this marker makes only part of the journey
    if (part) bits.push(esc(part));
    const details = Object.entries(mi.details || {}).filter(([, v]) => v).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ');
    if (details) bits.push(`<span class="muted">${details}</span>`);
    let line = bits.join(' · ');
    if (mi.confidence) line += ' ' + gradeBadgeHTML(mi.confidence, mi.reason);
    if (mi.note) line += ` <span class="muted">– ${esc(mi.note)}</span>`;
    if (mi.sourceId) line += ' ' + citeHTML(mi.sourceId, mi.page);
    line += ` <span class="muted mirror-from">from ${esc(o.name)}'s ${esc(mi.factTitle)} fact${mi.member ? ', which applies to its members' : mi.placed ? ', which also places this marker' : mi.covered ? '; the longer journey it is part of places this marker' : ''}</span>`;
    return opts.bare ? line : `<li class="mirror" title="Shown here from ${esc(o.name)}'s marker; edit it there">${line}</li>`;
  }

  // Combobox for choosing a marker. Returns an element with getValue()/setValue().
  function markerSelect({ value = null, onChange, placeholder = 'Search markers…', exclude = [] } = {}) {
    const wrap = h('div', { class: 'mselect' });
    const input = h('input', { type: 'text', placeholder, autocomplete: 'off' });
    const clear = h('button', { class: 'clear', type: 'button', title: 'Clear' }, '✕');
    const list = h('div', { class: 'mselect-list hidden' });
    wrap.append(input, clear, list);
    let selected = value;
    const setLabel = () => { const m = selected && Store.marker(selected); input.value = m ? Store.displayName(m) : ''; };
    setLabel();
    function render() {
      const q = input.value.trim().toLowerCase();
      const items = Store.markers().filter(m => !exclude.includes(m.id) && (!q || Store.matchesName(m, q)))
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60);
      list.innerHTML = '';
      for (const m of items) {
        list.append(h('div', {
          class: 'mselect-item',
          onmousedown: e => { e.preventDefault(); selected = m.id; setLabel(); list.classList.add('hidden'); input.blur(); onChange && onChange(m.id); }
        }, h('span', { class: 'swatch sm', style: { background: Store.displayColor(m) } }, Store.displayIcon(m)), Store.displayName(m),
          Store.otherNamesShown(m).length ? h('span', { class: 'muted' }, ' also ' + Store.otherNamesShown(m).join(', ')) : null,
          h('span', { class: 'muted' }, Store.category(m.categoryId)?.name || '')));
      }
      if (!items.length) list.append(h('div', { class: 'mselect-empty' }, 'No matches'));
      list.classList.remove('hidden');
    }
    input.addEventListener('focus', () => { input.select(); render(); });
    input.addEventListener('input', render);
    input.addEventListener('blur', () => { setTimeout(() => list.classList.add('hidden'), 120); setLabel(); });
    input.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!list.classList.contains('hidden')) e.stopPropagation(); input.blur(); } if (e.key === 'Enter') { const first = list.querySelector('.mselect-item'); if (first) first.dispatchEvent(new MouseEvent('mousedown')); } });
    clear.addEventListener('click', () => { selected = null; setLabel(); onChange && onChange(null); });
    wrap.getValue = () => selected;
    wrap.setValue = id => { selected = id; setLabel(); };
    return wrap;
  }

  // Centred dialog over everything. Returns { close, box }. Closes on ✕, Escape or a click on the backdrop.
  const modals = []; // the open dialogs, oldest first: Android's Back closes the newest (App.back)
  function topModal(side) {
    for (let i = modals.length - 1; i >= 0; i--) {
      if (!modals[i].overlay.isConnected) { modals.splice(i, 1); continue; }
      if (modals[i].side === !!side) return modals[i];
    }
    return null;
  }
  function modal({ title, body, width, onClose, side }) {
    const overlay = h('div', { class: 'modal-overlay' + (side ? ' side-modal' : '') }); // side: no backdrop, the map stays usable
    const close = () => { if (!overlay.isConnected) return; overlay.remove(); document.removeEventListener('keydown', onKey); const k = modals.indexOf(rec); if (k >= 0) modals.splice(k, 1); onClose && onClose(); };
    const rec = { close, overlay, side: !!side, title: typeof title === 'string' ? title : '' };
    // One press of Escape closes one: the newest in front, then a panel at the side, but none that the full-screen editor hides (31.16)
    const next = () => topModal(false) || (document.body.classList.contains('editing') ? null : topModal(true));
    const onKey = e => { if (e.key !== 'Escape' || e.repeat || next() !== rec) return; e.stopImmediatePropagation(); close(); };
    const box = h('div', { class: 'modal', style: width ? { width: /px$/.test(width) ? `calc(${width} * var(--fs))` : width } : null }, // dialogs grow with the Size setting
      h('div', { class: 'modal-head' }, h('h2', {}, title), h('button', { class: 'icon-btn', title: 'Close', onclick: close }, '✕')),
      h('div', { class: 'modal-body' }, body));
    overlay.append(box);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    modals.push(rec);
    return { close, box };
  }

  // The +, −, ⌂ and Fit buttons of a drawing (Ties, Network, Family). Pinching is off in the drawings, so these
  // and a one-finger drag are how the view moves.
  function zoomTools({ zoomBy, home, fit }) {
    const stop = fn => e => { e.stopPropagation(); fn(); };
    return h('div', { class: 'zoom-tools' },
      h('button', { title: 'Larger', onclick: stop(() => zoomBy(1.3)) }, '+'),
      h('button', { title: 'Smaller', onclick: stop(() => zoomBy(1 / 1.3)) }, '−'),
      h('button', { title: 'Reading size, centred on the chosen marker', onclick: stop(home) }, '⌂'),
      h('button', { class: 'fit', title: 'Fit the whole drawing in the window', onclick: stop(fit) }, 'Fit'));
  }
  // One finger (or the mouse) drags a drawing and the mouse wheel zooms it; two-finger pinching is ignored.
  const zoomFilter = e => (!e.ctrlKey || e.type === 'wheel') && !e.button && !(e.touches && e.touches.length > 1);

  // A marker's information in a dialog, for markers the Map tab has no bubble for (nothing placed on the map).
  let card = null;
  function closeMarkerCard() { if (card) card.close(); }
  function markerCard(id) {
    const m = Store.marker(id); if (!m) return;
    closeMarkerCard();
    const t = window.App && App.currentTab() === 'map' && window.MapView ? MapView.time() : null;
    const body = h('div', { html: markerInfoHTML(m, t) });
    card = modal({ title: 'Marker information', body, width: '460px', onClose: () => { card = null; } });
  }

  // Size guard for the graph views: instead of drawing a huge graph at once, say how big it is and offer a button.
  const GRAPH_LIMIT = 300;
  function sizeGuard({ count, noun = 'markers', onDraw }) {
    return h('div', { class: 'graph-empty ask' },
      h('div', {}, h('div', { style: { fontSize: 'calc(15px * var(--fs))', marginBottom: '10px' } }, `This would draw ${count.toLocaleString()} ${noun}.`),
        h('div', { class: 'muted', style: { marginBottom: '14px' } }, 'A graph this size can be slow on a tablet. Narrow the choice, or draw it anyway.'),
        h('button', { class: 'primary', onclick: onDraw }, 'Draw it')));
  }

  function download(filename, text) {
    const blob = new Blob([text], { type: /\.txt$/i.test(filename) ? 'text/plain' : 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  return { esc, h, toast, textToHTML, parseLatLng, factWhenHTML, mirrorWhenHTML, zoomTools, zoomFilter, markerCard, closeMarkerCard, select, sourceSelect, promptNewSource, citeHTML, fieldTree, markerInfoHTML, factLineHTML, mirrorLineHTML, whereItems, whereRows, partText, journeyText, tieHTML, markerSelect, modal, topModal, download, sizeGuard, GRAPH_LIMIT,
    reliabilitySelect, confidenceSelect, gradeBadgeHTML, reliabilityHTML, RELIABILITY_LABELS, CONFIDENCE_LABELS, CONFIDENCE_GLYPH };
})();
