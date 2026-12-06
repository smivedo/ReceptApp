/* Mijn recepten: lokale receptenapp. Alle gegevens blijven in de browser van dit apparaat. */
(function () {
  'use strict';

  // Versienummer: houd dit gelijk met VERSION in sw.js ('recepten-v' + nummer). Bij elke update beide ophogen.
  var APP_VERSION = '6';

  // ---------- kleine hulpjes ----------
  function h(tag, props) {
    var el = document.createElement(tag);
    var p = props || {};
    Object.keys(p).forEach(function (k) {
      var v = p[k];
      if (v === false || v == null) return;
      if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) { kid.forEach(function (k) { append(el, k); }); return; }
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  var $app = document.getElementById('app');
  var $toast = document.getElementById('toast');
  var toastTimer;
  function toast(msg, isError) {
    $toast.textContent = msg;
    $toast.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $toast.className = ''; }, isError ? 6000 : 3000);
  }
  function store(key, val) {
    try { if (val === undefined) return localStorage.getItem(key); localStorage.setItem(key, val); } catch (e) { return null; }
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function slug(s) {
    return (s || 'recept').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'recept';
  }
  function safeUrl(u) {
    try { var x = new URL(u); return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : ''; } catch (e) { return ''; }
  }
  function strList(a, max) {
    if (!Array.isArray(a)) return [];
    return a.map(function (s) { return String(s == null ? '' : s).trim(); }).filter(Boolean).slice(0, max || 300);
  }

  // ---------- opslag (IndexedDB) ----------
  var memory = null; // noodoplossing als IndexedDB niet beschikbaar is (bijvoorbeeld privévenster)
  var dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) return reject(new Error('geen IndexedDB'));
      var req = indexedDB.open('recepten', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('recipes', { keyPath: 'id' }); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    }).catch(function (e) { memory = memory || []; dbPromise = null; console.warn('Opslag niet beschikbaar, tijdelijk geheugen gebruikt', e); return null; });
    return dbPromise;
  }
  function tx(mode, fn) {
    return openDb().then(function (db) {
      if (!db) return fn(null);
      return new Promise(function (resolve, reject) {
        var t = db.transaction('recipes', mode);
        var out = fn(t.objectStore('recipes'));
        t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error); };
      });
    });
  }
  var Store = {
    all: function () {
      if (memory) return Promise.resolve(memory.slice());
      return tx('readonly', function (s) { return s ? s.getAll() : (memory || []); }).then(function (r) { return memory ? memory.slice() : r; });
    },
    get: function (id) {
      return Store.all().then(function (all) { return all.filter(function (r) { return r.id === id; })[0] || null; });
    },
    put: function (r) {
      if (memory) { memory = memory.filter(function (x) { return x.id !== r.id; }).concat([r]); return Promise.resolve(r); }
      return tx('readwrite', function (s) { return s ? s.put(r) : null; }).then(function () { return memory ? Store.put(r) : r; });
    },
    del: function (id) {
      if (memory) { memory = memory.filter(function (x) { return x.id !== id; }); return Promise.resolve(); }
      return tx('readwrite', function (s) { return s ? s.delete(id) : null; });
    }
  };

  // Alleen echte afbeeldingen uit onze eigen foto-functie of een export ervan worden bewaard.
  function safePhoto(p) {
    if (typeof p !== 'string') return '';
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(p)) return '';
    return p.length <= 900000 ? p : '';
  }
  // Foto van het gerecht verkleinen zodat opslaan en delen licht blijft.
  function photoToDataUrl(file) {
    return loadBitmap(file).then(function (bmp) {
      var scale = Math.min(1, 1000 / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * scale));
      c.height = Math.max(1, Math.round(bmp.height * scale));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      return c.toDataURL('image/jpeg', 0.8);
    });
  }

  function cleanRecipe(r) {
    var now = new Date().toISOString();
    return {
      photo: safePhoto(r.photo),
      id: String(r.id || uid()),
      title: String(r.title || 'Naamloos recept').trim().slice(0, 200) || 'Naamloos recept',
      servings: String(r.servings || '').trim().slice(0, 60),
      ingredients: strList(r.ingredients, 300),
      steps: strList(r.steps, 200),
      labels: strList(r.labels, 20).map(function (l) { return l.slice(0, 40); }),
      notes: String(r.notes || '').slice(0, 5000),
      sourceUrl: safeUrl(r.sourceUrl || ''),
      createdAt: String(r.createdAt || now),
      updatedAt: String(r.updatedAt || now)
    };
  }

  // ---------- tekst omzetten naar recept ----------
  var BULLET = /^[-–—•·*●▪■]\s*/;
  var ING_HEAD = /^(ingredi[eë]nten|benodigdheden|boodschappenlijst|wat heb je nodig|je hebt nodig|ingredients)\b/i;
  var STEP_HEAD = /^(bereiding(swijze)?|werkwijze|instructies|stappen|aanpak|zo maak je het|directions|method|instructions|preparation)\b/i;
  var STEP_MARK = /^\d{1,2}[.)]\s+\S/;
  var ING_START = /^(\d|[½¼¾⅓⅔⅛]|een\b|één\b|twee\b|drie\b|vier\b|vijf\b|half\b|halve\b|snufje|mespunt|scheut|handje|takje|teentje|teen\b|beetje|naar smaak|peper|zout|olijfolie|boter)/i;

  function parseRecipe(text) {
    var lines = String(text || '').replace(/\r/g, '').split('\n')
      .map(function (l) { return l.replace(/[ \t ]+/g, ' ').trim(); })
      .filter(Boolean);
    var out = { title: '', servings: '', ingredients: [], steps: [], notes: '' };
    if (!lines.length) return out;

    out.title = lines.shift().replace(/[:.\s]+$/, '');
    // aantal personen
    for (var i = 0; i < Math.min(lines.length, 12); i++) {
      var m = lines[i].match(/(?:voor\s+)?(\d+(?:\s?[-–]\s?\d+)?)\s*(personen|persoon|porties|portie|pers\.?)/i);
      if (m && lines[i].length < 45 && !ING_HEAD.test(lines[i]) ) {
        out.servings = m[1] + ' ' + (/^1$/.test(m[1]) ? 'persoon' : 'personen');
        lines.splice(i, 1);
        break;
      }
    }

    var mode = 'pre'; // pre, ing, step
    var intro = [];
    var sawIngredient = false;
    lines.forEach(function (raw) {
      if (raw.length <= 45 && ING_HEAD.test(raw)) { mode = 'ing'; return; }
      if (raw.length <= 45 && STEP_HEAD.test(raw)) { mode = 'step'; return; }
      var marked = STEP_MARK.test(raw);
      var line = raw.replace(BULLET, '').replace(/^\d{1,2}[.)]\s+/, '').trim();
      if (!line) return;

      if (mode === 'ing') { out.ingredients.push(raw.replace(BULLET, '').trim()); return; }
      if (mode === 'step') { addStep(line, marked); return; }
      // zonder kopjes: raden die op een hoeveelheid lijken zijn ingrediënten
      if (!marked && ING_START.test(raw.replace(BULLET, '')) && raw.length < 100) {
        sawIngredient = true;
        out.ingredients.push(raw.replace(BULLET, '').trim());
      } else if (sawIngredient || marked) {
        addStep(line, marked);
      } else {
        intro.push(line);
      }
    });
    function addStep(line, marked) {
      var prev = out.steps[out.steps.length - 1];
      if (!prev || marked || /[.!?]$/.test(prev)) out.steps.push(line);
      else out.steps[out.steps.length - 1] = prev + ' ' + line;
    }
    out.notes = intro.join('\n');
    return out;
  }

  // ---------- scannen met OCR (draait volledig in de browser) ----------
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (document.querySelector('script[data-src="' + src + '"]')) return resolve();
      var s = document.createElement('script');
      s.src = src; s.dataset.src = src;
      s.onload = resolve; s.onerror = function () { reject(new Error('Kon de scanner niet laden. Open de app eenmalig met internet.')); };
      document.head.appendChild(s);
    });
  }
  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImage(); });
    }
    return viaImage();
    function viaImage() {
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('Deze foto kan niet worden geopend.')); };
        img.src = url;
      });
    }
  }
  // Foto verkleinen, grijs maken en contrast oprekken: dat geeft betere tekstherkenning.
  function prepareImage(file) {
    return loadBitmap(file).then(function (bmp) {
      var w = bmp.width, hgt = bmp.height;
      var scale = Math.min(1, 2200 / Math.max(w, hgt));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(hgt * scale));
      var ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      if (bmp.close) bmp.close();
      var img = ctx.getImageData(0, 0, c.width, c.height);
      var d = img.data, hist = new Uint32Array(256), n = c.width * c.height, i;
      for (i = 0; i < d.length; i += 4) {
        var g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
        d[i] = d[i + 1] = d[i + 2] = g; hist[g]++;
      }
      var lo = 0, hi = 255, acc = 0;
      for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.02) { lo = i; break; } }
      acc = 0;
      for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.02) { hi = i; break; } }
      if (hi - lo > 30) {
        var span = hi - lo;
        for (i = 0; i < d.length; i += 4) {
          var v = (d[i] - lo) * 255 / span;
          d[i] = d[i + 1] = d[i + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
      ctx.putImageData(img, 0, 0);
      return c;
    });
  }
  function scanFiles(files, onProgress) {
    var base = new URL('vendor/tesseract/', location.href).href;
    var worker, texts = [];
    return loadScript(base + 'tesseract.min.js').then(function () {
      var current = 0;
      return Tesseract.createWorker('nld', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base,
        langPath: base,
        gzip: true,
        cacheMethod: 'none',
        workerBlobURL: false,
        logger: function (m) {
          if (m.status === 'recognizing text') onProgress((current + m.progress) / files.length, 'Tekst lezen');
          else if (m.status && /load|init/i.test(m.status)) onProgress(current / files.length, 'Scanner voorbereiden');
        }
      }).then(function (w) {
        worker = w;
        var chain = Promise.resolve();
        files.forEach(function (f, idx) {
          chain = chain.then(function () {
            current = idx;
            onProgress(idx / files.length, files.length > 1 ? 'Foto ' + (idx + 1) + ' van ' + files.length : 'Foto voorbereiden');
            return prepareImage(f).then(function (canvas) { return worker.recognize(canvas); })
              .then(function (res) { texts.push(res.data.text || ''); });
          });
        });
        return chain;
      });
    }).then(function () {
      return worker.terminate().then(function () { return texts.join('\n\n'); });
    }, function (e) {
      if (worker) { try { worker.terminate(); } catch (x) { /* negeren */ } }
      throw e;
    });
  }

  // ---------- export en import ----------
  function recipeToText(r) {
    var out = [r.title];
    if (r.servings) out.push('Voor ' + r.servings);
    if (r.notes) out.push('', r.notes);
    out.push('', 'Ingrediënten');
    r.ingredients.forEach(function (i) { out.push('- ' + i); });
    out.push('', 'Bereiding');
    r.steps.forEach(function (s, n) { out.push((n + 1) + '. ' + s); });
    if (r.sourceUrl) out.push('', 'Bron: ' + r.sourceUrl);
    return out.join('\n');
  }
  // Bestand bewaren. Uitkomst: 'saved' (zelf een plek gekozen), 'downloaded' (naar de downloadmap van de browser),
  // 'shared' (via het deelmenu) of false (geannuleerd).
  var isTouchDevice = (navigator.maxTouchPoints || 0) > 1;
  function canPickFile() { return typeof window.showSaveFilePicker === 'function'; }
  function triggerDownload(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    return 'downloaded';
  }
  // "Opslaan als": een venster waarin je zelf de map en naam kiest (alleen in Chrome en Edge op de computer).
  function saveWithPicker(blob, name) {
    return window.showSaveFilePicker({
      suggestedName: name,
      types: [{ description: 'Receptenbestand', accept: { 'application/json': ['.json'] } }]
    }).then(function (handle) {
      return handle.createWritable().then(function (w) { return w.write(blob).then(function () { return w.close(); }); });
    }).then(function () { return 'saved'; }, function (e) {
      if (e && e.name === 'AbortError') return false;
      return triggerDownload(blob, name);
    });
  }
  function shareWithMenu(blob, name) {
    var file;
    try { file = new File([blob], name, { type: 'application/json' }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: 'Recepten' }).then(function () { return 'shared'; }, function (e) {
        if (e && e.name === 'AbortError') return false;
        return triggerDownload(blob, name);
      });
    }
    return Promise.resolve(triggerDownload(blob, name));
  }
  // how: 'share' = deelmenu (voor versturen), 'save' = opslaan op dit apparaat
  function saveBlobFile(blob, name, how) {
    if (how === 'save') return canPickFile() ? saveWithPicker(blob, name) : Promise.resolve(triggerDownload(blob, name));
    return shareWithMenu(blob, name);
  }
  // Voor een back-up: kies zelf een plek als dat kan, anders het deelmenu op een telefoon, anders downloaden.
  function backupHow() { return (canPickFile() || !isTouchDevice) ? 'save' : 'share'; }
  function exportRecipes(recipes, name, isFullBackup, how) {
    var payload = { app: 'recepten', version: 1, exportedAt: new Date().toISOString(), recipes: recipes };
    var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    return saveBlobFile(blob, name, how || 'share').then(function (result) {
      if (result && isFullBackup) store('laatsteExport', new Date().toISOString());
      return result;
    });
  }
  function savedMessage(result, what) {
    if (result === 'saved') return what + ' opgeslagen.';
    if (result === 'downloaded') return what + ' gedownload. Kijk in de downloadmap van je browser.';
    return what + ' klaar.';
  }
  function fingerprint(r) {
    return (r.title + '|' + r.ingredients.join(';')).toLowerCase().replace(/\s+/g, ' ');
  }
  function importFiles(files) {
    var added = 0, skipped = 0, failed = 0;
    return Store.all().then(function (existing) {
      var ids = {}, prints = {};
      existing.forEach(function (r) { ids[r.id] = 1; prints[fingerprint(r)] = 1; });
      var chain = Promise.resolve();
      Array.prototype.forEach.call(files, function (f) {
        chain = chain.then(function () { return f.text(); }).then(function (txt) {
          var data = JSON.parse(txt);
          if (!data || data.app !== 'recepten' || !Array.isArray(data.recipes)) throw new Error('geen receptenbestand');
          var inner = Promise.resolve();
          data.recipes.forEach(function (raw) {
            inner = inner.then(function () {
              var r = cleanRecipe(raw);
              if (ids[r.id] || prints[fingerprint(r)]) { skipped++; return; }
              ids[r.id] = 1; prints[fingerprint(r)] = 1;
              return Store.put(r).then(function () { added++; });
            });
          });
          return inner;
        }).catch(function () { failed++; });
      });
      return chain;
    }).then(function () { return { added: added, skipped: skipped, failed: failed }; });
  }
  function runImport(files) {
    if (!files || !files.length) return;
    importFiles(files).then(function (res) {
      if (res.failed && !res.added && !res.skipped) toast('Dit is geen geldig receptenbestand.', true);
      else toast(res.added + ' recept' + (res.added === 1 ? '' : 'en') + ' toegevoegd' + (res.skipped ? ', ' + res.skipped + ' had je al' : '') + (res.failed ? ', ' + res.failed + ' bestand(en) overgeslagen' : '') + '.');
      route();
    });
  }
  var $importInput = document.getElementById('import-input');
  $importInput.addEventListener('change', function () {
    // Eerst een kopie maken: het lege maken van het veld leegt ook de oorspronkelijke bestandenlijst.
    var f = Array.prototype.slice.call($importInput.files || []);
    $importInput.value = '';
    runImport(f);
  });

  // ---------- slepen en plakken van bestanden en afbeeldingen ----------
  // Het scherm dat open staat kan hier afbeeldingen opvangen (bij Toevoegen: scannen, bij Bewerken: foto bij het recept).
  var hooks = { image: null, pending: null };
  function isJsonFile(f) { return /json/i.test(f.type) || /\.json$/i.test(f.name || ''); }
  function isImageFile(f) { return /^image\//.test(f.type); }

  var $drop = h('div', { class: 'dropzone', hidden: true, 'aria-hidden': 'true' }, h('div', { class: 'dropbox' }));
  document.body.appendChild($drop);
  var dragDepth = 0;
  function hasFiles(e) {
    var t = e.dataTransfer && e.dataTransfer.types;
    return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0;
  }
  window.addEventListener('dragenter', function (e) {
    if (!hasFiles(e)) return;
    dragDepth++;
    $drop.firstChild.textContent = hooks.image
      ? 'Laat los: een receptbestand wordt geïmporteerd, een afbeelding wordt gebruikt.'
      : 'Laat een receptbestand los om het te importeren.';
    $drop.hidden = false;
  });
  window.addEventListener('dragleave', function (e) {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $drop.hidden = true;
  });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    dragDepth = 0; $drop.hidden = true;
    var dt = e.dataTransfer;
    if (!dt) return;
    var files = Array.prototype.slice.call(dt.files || []);
    if (!files.length) {
      // Sommige browsers geven bij een afbeelding van een website alleen een link mee, geen bestand.
      var types = Array.prototype.slice.call(dt.types || []);
      if (types.indexOf('text/uri-list') >= 0 || types.indexOf('text/html') >= 0) {
        e.preventDefault();
        toast('Deze afbeelding kan ik niet direct overnemen. Kopieer hem (rechtsklik, Kopieer afbeelding) en plak hem hier met Cmd+V.', true);
      }
      return;
    }
    e.preventDefault();
    var json = files.filter(isJsonFile), images = files.filter(isImageFile);
    if (json.length) runImport(json);
    if (images.length) {
      if (hooks.image) hooks.image(images);
      else if (!json.length) toast('Open eerst "Recept toevoegen" of "Bewerken" om een afbeelding te gebruiken.', true);
    }
    if (!json.length && !images.length) toast('Dit bestandstype herken ik niet. Sleep een receptbestand (.json) of een afbeelding.', true);
  });
  // Een gekopieerde afbeelding plakken (Cmd+V of Ctrl+V). Gewone tekst plakken blijft gewoon werken.
  document.addEventListener('paste', function (e) {
    if (!hooks.image) return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    var imgs = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
        var f = items[i].getAsFile();
        if (f) imgs.push(f);
      }
    }
    if (imgs.length) { e.preventDefault(); hooks.image(imgs); }
  });
  // Knop "Foto plakken": leest de afbeelding van het klembord (werkt op de meeste moderne browsers).
  function readClipboardImage() {
    if (!(navigator.clipboard && navigator.clipboard.read)) {
      return Promise.reject(new Error('Plakken met een knop werkt hier niet. Gebruik Cmd+V op de Mac, of houd je vinger in een tekstveld en kies Plak.'));
    }
    return navigator.clipboard.read().then(function (items) {
      for (var i = 0; i < items.length; i++) {
        var type = items[i].types.filter(function (t) { return /^image\//.test(t); })[0];
        if (type) return items[i].getType(type).then(function (blob) { return new File([blob], 'geplakt-' + Date.now(), { type: blob.type }); });
      }
      throw new Error('Er staat geen afbeelding op het klembord. Kopieer eerst een afbeelding, bijvoorbeeld met rechtsklik en Kopieer afbeelding.');
    }, function () { throw new Error('Geen toegang tot het klembord. Gebruik Cmd+V op de Mac, of houd je vinger in een tekstveld en kies Plak.'); });
  }

  // ---------- schermen ----------
  var state = { query: '', label: '', sort: 'new', draft: null, raw: '' };

  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  function viewList() {
    return Store.all().then(function (all) {
      var labels = {};
      all.forEach(function (r) { r.labels.forEach(function (l) { labels[l] = 1; }); });
      var q = state.query.trim().toLowerCase();
      var shown = all.filter(function (r) {
        if (state.label && r.labels.indexOf(state.label) < 0) return false;
        if (!q) return true;
        return r.title.toLowerCase().indexOf(q) >= 0 ||
          r.ingredients.some(function (i) { return i.toLowerCase().indexOf(q) >= 0; }) ||
          r.labels.some(function (l) { return l.toLowerCase().indexOf(q) >= 0; });
      });
      shown.sort(state.sort === 'az'
        ? function (a, b) { return a.title.localeCompare(b.title, 'nl'); }
        : function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });

      var last = store('laatsteExport');
      var days = last ? (Date.now() - new Date(last).getTime()) / 86400000 : Infinity;
      var remind = all.length > 0 && days > 30 && store('herinneringUitgesteld') !== new Date().toISOString().slice(0, 10);

      var list = h('ul', { class: 'list', id: 'recipe-list' });
      function fillList() {
        list.textContent = '';
        shown.forEach(function (r) {
          list.appendChild(h('li', null, h('button', { class: 'card', onclick: function () { go('#/r/' + encodeURIComponent(r.id)); } },
            h('span', { class: 'cardrow' },
              r.photo ? h('img', { class: 'thumb', src: r.photo, alt: '' }) : null,
              h('span', { class: 'cardtext' },
                h('span', { class: 'title' }, r.title),
                h('span', { class: 'meta' }, [r.ingredients.length + (r.ingredients.length === 1 ? ' ingrediënt' : ' ingrediënten'), r.servings ? r.servings : '', r.labels.join(', ')].filter(Boolean).join(' · ')))))));
        });
      }
      fillList();

      var search = h('input', {
        type: 'search', placeholder: 'Zoek op naam of ingrediënt', value: state.query, 'aria-label': 'Zoeken',
        oninput: function (e) {
          state.query = e.target.value; q = state.query.trim().toLowerCase();
          shown = all.filter(function (r) {
            if (state.label && r.labels.indexOf(state.label) < 0) return false;
            if (!q) return true;
            return r.title.toLowerCase().indexOf(q) >= 0 ||
              r.ingredients.some(function (i) { return i.toLowerCase().indexOf(q) >= 0; }) ||
              r.labels.some(function (l) { return l.toLowerCase().indexOf(q) >= 0; });
          }).sort(state.sort === 'az' ? function (a, b) { return a.title.localeCompare(b.title, 'nl'); } : function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
          fillList();
        }
      });

      var content = [
        h('div', { class: 'topbar' }, h('h1', null, 'Mijn recepten')),
        all.length ? h('p', { class: 'muted' }, all.length + (all.length === 1 ? ' recept' : ' recepten') + ' op dit apparaat') : null,
        remind ? h('div', { class: 'banner' },
          h('p', null, last ? 'Je laatste back-up is al meer dan 30 dagen oud.' : 'Je hebt nog geen back-up gemaakt.'),
          h('div', { class: 'row' },
            h('button', { onclick: doBackup }, 'Back-up maken'),
            h('button', { class: 'secondary', onclick: function () { store('herinneringUitgesteld', new Date().toISOString().slice(0, 10)); route(); } }, 'Later'))) : null
      ];
      if (all.length) {
        content.push(search);
        if (Object.keys(labels).length) {
          content.push(h('div', { class: 'chips' }, Object.keys(labels).sort().map(function (l) {
            return h('button', { class: 'chip', 'aria-pressed': state.label === l ? 'true' : 'false',
              onclick: function () { state.label = state.label === l ? '' : l; route(); } }, l);
          })));
        }
        content.push(h('div', { class: 'row', style: 'margin-top:10px' },
          h('label', { class: 'small muted', for: 'sort', style: 'margin:0;font-weight:400' }, 'Sorteren:'),
          h('select', { id: 'sort', style: 'width:auto', onchange: function (e) { state.sort = e.target.value; route(); } },
            h('option', { value: 'new', selected: state.sort === 'new' }, 'Nieuwste eerst'),
            h('option', { value: 'az', selected: state.sort === 'az' }, 'A tot Z'))));
        content.push(list);
        if (!shown.length) content.push(h('p', { class: 'muted', style: 'margin-top:18px' }, 'Geen recepten gevonden.'));
      } else {
        content.push(h('div', { class: 'empty' },
          h('div', { class: 'big', 'aria-hidden': 'true' }, '🍲'),
          h('h2', null, 'Nog geen recepten'),
          h('p', null, 'Scan een recept van oma, uit een tijdschrift of kookboek, plak er een van een website, of typ er zelf een in.'),
          h('div', { class: 'row', style: 'justify-content:center' },
            h('button', { onclick: function () { go('#/add'); } }, 'Eerste recept toevoegen'),
            h('button', { class: 'secondary', onclick: function () { $importInput.click(); } }, 'Recepten importeren'))));
      }
      content.push(h('div', { class: 'footer-actions stack' },
        h('details', { style: 'margin:0' },
          h('summary', null, 'Delen en back-up'),
          h('p', { class: 'small muted' }, 'Je recepten staan alleen op dit apparaat. Met een bestand zet je ze op een ander apparaat of stuur je ze naar familie. Dat kan via AirDrop, mail of WhatsApp. Wie het bestand ontvangt, kiest in de app Importeren.'),
          h('div', { class: 'row', style: 'margin:8px 0 12px' },
            h('button', { class: 'secondary', onclick: doBackup, disabled: !all.length }, canPickFile() ? 'Alles opslaan als…' : 'Alles exporteren'),
            h('button', { class: 'secondary', onclick: function () { $importInput.click(); } }, 'Importeren')),
          h('p', { class: 'small muted' }, canPickFile()
            ? 'Je kiest zelf in welke map het bestand wordt opgeslagen.'
            : (isTouchDevice
              ? 'Je kiest in het deelmenu waar het bestand heen gaat, bijvoorbeeld Bewaar in Bestanden.'
              : 'Het bestand komt in de downloadmap van je browser. Wil je zelf een map kiezen, zet dan in de instellingen van je browser aan dat die bij elke download vraagt.')),
          h('p', { class: 'small muted' }, 'Tip: maak af en toe een back-up. Een browser kan opgeslagen gegevens opruimen als de opslagruimte vol raakt of als je de app lang niet opent.'))));
      content.push(h('p', { class: 'small muted', id: 'app-version', style: 'text-align:center;margin-top:24px' }, 'Versie ' + APP_VERSION));
      content.push(h('button', { class: 'fab no-print', onclick: function () { go('#/add'); } }, '+ Nieuw recept'));
      return content;
    });
  }
  function doBackup() {
    Store.all().then(function (all) {
      if (!all.length) return toast('Er zijn nog geen recepten om te exporteren.', true);
      return exportRecipes(all, 'recepten-' + new Date().toISOString().slice(0, 10) + '.json', true, backupHow()).then(function (result) {
        if (result) toast(savedMessage(result, 'Back-up'));
        route();
      });
    });
  }

  function viewDetail(id) {
    return Store.get(id).then(function (r) {
      if (!r) return [h('p', null, 'Dit recept bestaat niet (meer).'), h('button', { onclick: function () { go('#/'); } }, 'Terug naar de lijst')];
      var wake = null, wakeBtn;
      function toggleWake() {
        if (!('wakeLock' in navigator)) return toast('Je browser ondersteunt dit niet.', true);
        if (wake) { wake.release(); wake = null; wakeBtn.textContent = 'Scherm aan laten'; return; }
        navigator.wakeLock.request('screen').then(function (l) {
          wake = l; wakeBtn.textContent = 'Scherm mag weer uit';
          l.addEventListener('release', function () { wake = null; if (wakeBtn) wakeBtn.textContent = 'Scherm aan laten'; });
        }).catch(function () { toast('Het scherm aan laten staan lukt nu niet.', true); });
      }
      wakeBtn = h('button', { class: 'secondary no-print', onclick: toggleWake }, 'Scherm aan laten');
      var url = safeUrl(r.sourceUrl);
      return [
        h('div', { class: 'topbar no-print' }, h('button', { class: 'link', onclick: function () { go('#/'); } }, '← Alle recepten')),
        h('h1', null, r.title),
        r.photo ? h('img', { class: 'dish', src: r.photo, alt: 'Foto van ' + r.title }) : null,
        h('p', { class: 'muted' }, [r.servings ? 'Voor ' + r.servings : ''].filter(Boolean).join('')),
        r.labels.length ? h('p', null, r.labels.map(function (l) { return h('span', { class: 'tag' }, l); })) : null,
        r.notes ? h('div', { class: 'notes' }, r.notes) : null,
        h('h2', null, 'Ingrediënten'),
        h('p', { class: 'small muted no-print' }, 'Tik op een ingrediënt om het af te vinken.'),
        h('ul', { class: 'ingredients' }, r.ingredients.map(function (i) {
          var grouplike = /:$/.test(i);
          var li = h('li', { class: grouplike ? 'group' : '' }, i);
          if (!grouplike) li.addEventListener('click', function () { li.classList.toggle('done'); });
          return li;
        })),
        h('h2', null, 'Bereiding'),
        h('ol', { class: 'steps' }, r.steps.map(function (s) { return h('li', null, h('span', null, s)); })),
        url ? h('p', { style: 'margin-top:20px' }, 'Bron: ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url)) : null,
        h('div', { class: 'footer-actions stack no-print' },
          h('div', { class: 'row' },
            h('button', { onclick: function () { go('#/edit/' + encodeURIComponent(r.id)); } }, 'Bewerken'),
            h('button', { class: 'secondary', onclick: function () {
              exportRecipes([r], 'recept-' + slug(r.title) + '.json', false, 'share').then(function (result) { if (result) toast(result === 'downloaded' ? savedMessage(result, 'Receptbestand') : 'Recept klaar om te delen.'); });
            } }, 'Delen met familie'),
            h('button', { class: 'secondary', onclick: function () {
              exportRecipes([r], 'recept-' + slug(r.title) + '.json', false, 'save').then(function (result) { if (result) toast(savedMessage(result, 'Receptbestand')); });
            } }, canPickFile() ? 'Opslaan als…' : 'Opslaan als bestand')),
          h('div', { class: 'row' },
            h('button', { class: 'secondary', onclick: function () {
              var t = recipeToText(r);
              if (navigator.share) navigator.share({ title: r.title, text: t }).catch(function () {});
              else if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('Tekst gekopieerd.'); }, function () { toast('Kopiëren lukt niet.', true); });
            } }, 'Deel als tekst'),
            h('button', { class: 'secondary', onclick: function () { window.print(); } }, 'Afdrukken'),
            wakeBtn),
          h('p', { class: 'small muted' }, '"Delen met familie" maakt een bestand dat de ander in de app kan importeren. "Deel als tekst" werkt ook voor mensen zonder de app.'),
          h('button', { class: 'danger', onclick: function () {
            if (confirm('Dit recept verwijderen? Dit kan niet ongedaan worden gemaakt.')) Store.del(r.id).then(function () { toast('Recept verwijderd.'); go('#/'); });
          } }, 'Verwijderen'))
      ];
    });
  }

  function viewEdit(id) {
    var myToken = renderToken; // dit scherm vangt afbeeldingen alleen op zolang het in beeld is
    var load = id === 'new'
      ? Promise.resolve(state.draft ? Object.assign({}, state.draft) : {})
      : Store.get(id);
    return load.then(function (r) {
      if (!r) return [h('p', null, 'Dit recept bestaat niet (meer).'), h('button', { onclick: function () { go('#/'); } }, 'Terug')];
      var isNew = id === 'new';
      var f = {
        title: h('input', { type: 'text', value: r.title || '', required: true, autocomplete: 'off' }),
        servings: h('input', { type: 'text', value: r.servings || '', placeholder: 'Bijvoorbeeld 4 personen', autocomplete: 'off' }),
        ingredients: h('textarea', { rows: 9, value: (r.ingredients || []).join('\n'), placeholder: '500 g aardappelen\n2 uien\n1 el boter' }),
        steps: h('textarea', { rows: 10, value: (r.steps || []).join('\n'), placeholder: 'Eén stap per regel' }),
        labels: h('input', { type: 'text', value: (r.labels || []).join(', '), placeholder: 'soep, winter, oma', autocomplete: 'off' }),
        notes: h('textarea', { rows: 3, value: r.notes || '' }),
        url: h('input', { type: 'url', value: r.sourceUrl || '', placeholder: 'https://...', autocomplete: 'off' })
      };
      function lines(t) { return t.split('\n').map(function (s) { return s.trim(); }).filter(Boolean); }
      var photo = safePhoto(r.photo);
      var photoBox = h('div', null);
      var photoInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
      function drawPhoto() {
        photoBox.textContent = '';
        if (photo) photoBox.appendChild(h('img', { class: 'dish', src: photo, alt: 'Foto van het gerecht' }));
        photoBox.appendChild(h('div', { class: 'row' },
          h('button', { type: 'button', class: 'secondary', onclick: function () { photoInput.click(); } }, photo ? 'Andere foto' : 'Foto toevoegen'),
          h('button', { type: 'button', class: 'secondary', onclick: function () {
            readClipboardImage().then(function (file) { setPhotoFile(file); }, function (e) { toast(e.message, true); });
          } }, 'Foto plakken'),
          photo ? h('button', { type: 'button', class: 'secondary', onclick: function () { photo = ''; drawPhoto(); } }, 'Foto verwijderen') : null));
        photoBox.appendChild(h('p', { class: 'small muted' }, 'Tip: op een website kun je een afbeelding kopiëren (rechtsklik, Kopieer afbeelding) en hier plakken met Cmd+V. Slepen van een afbeelding op dit scherm kan ook.'));
      }
      drawPhoto();
      function setPhotoFile(file) {
        if (!file) return;
        photoToDataUrl(file).then(function (url) {
          var ok = safePhoto(url);
          if (!ok) return toast('Deze foto is te groot om te bewaren.', true);
          photo = ok; drawPhoto(); toast('Foto toegevoegd.');
        }, function () { toast('Deze foto kan niet worden geopend.', true); });
      }
      photoInput.addEventListener('change', function () {
        var file = photoInput.files && photoInput.files[0];
        photoInput.value = '';
        setPhotoFile(file);
      });
      hooks.pending = { token: myToken, fn: function (files) { setPhotoFile(files[0]); } };
      function save(e) {
        e.preventDefault();
        var title = f.title.value.trim();
        if (!title) { f.title.focus(); return toast('Geef het recept een naam.', true); }
        var now = new Date().toISOString();
        var rec = cleanRecipe({
          id: isNew ? uid() : r.id,
          title: title,
          servings: f.servings.value,
          ingredients: lines(f.ingredients.value),
          steps: lines(f.steps.value),
          labels: f.labels.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean),
          notes: f.notes.value,
          photo: photo,
          sourceUrl: f.url.value.trim(),
          createdAt: isNew ? now : r.createdAt,
          updatedAt: now
        });
        Store.put(rec).then(function () {
          state.draft = null; state.raw = '';
          toast('Recept opgeslagen.');
          go('#/r/' + encodeURIComponent(rec.id));
        }, function () { toast('Opslaan is niet gelukt. Is er nog opslagruimte op dit apparaat?', true); });
      }
      return [
        h('div', { class: 'topbar' }, h('button', { class: 'link', type: 'button', onclick: function () { history.back(); } }, '← Terug')),
        h('h1', null, isNew ? 'Nieuw recept' : 'Recept bewerken'),
        isNew && state.raw ? h('details', null, h('summary', null, 'Oorspronkelijke tekst bekijken'), h('pre', { class: 'raw' }, state.raw)) : null,
        h('form', { onsubmit: save, novalidate: true },
          h('label', { for: 'f-title' }, 'Naam'), setId(f.title, 'f-title'),
          h('label', { for: 'f-serv' }, 'Aantal personen ', h('span', { class: 'hint' }, '(mag leeg)')), setId(f.servings, 'f-serv'),
          h('label', { for: 'f-ing' }, 'Ingrediënten ', h('span', { class: 'hint' }, '(één per regel)')), setId(f.ingredients, 'f-ing'),
          h('label', { for: 'f-steps' }, 'Bereiding ', h('span', { class: 'hint' }, '(één stap per regel)')), setId(f.steps, 'f-steps'),
          h('label', { for: 'f-labels' }, 'Labels ', h('span', { class: 'hint' }, '(met komma\'s, mag leeg)')), setId(f.labels, 'f-labels'),
          h('label', { for: 'f-notes' }, 'Opmerkingen ', h('span', { class: 'hint' }, '(mag leeg)')), setId(f.notes, 'f-notes'),
          h('label', { for: 'f-url' }, 'Link naar de bron ', h('span', { class: 'hint' }, '(mag leeg)')), setId(f.url, 'f-url'),
          h('label', null, 'Foto van het gerecht ', h('span', { class: 'hint' }, '(mag leeg)')), photoBox, photoInput,
          h('div', { class: 'row', style: 'margin-top:22px' },
            h('button', { type: 'submit' }, 'Opslaan'),
            h('button', { type: 'button', class: 'secondary', onclick: function () { history.back(); } }, 'Annuleren')))
      ];
    });
    function setId(el, id) { el.id = id; return el; }
  }

  var AI_PROMPT = [
    'Zet het onderstaande recept om in dit vaste formaat, in het Nederlands:',
    '',
    'Eerste regel: de naam van het recept',
    'Tweede regel: Voor 4 personen (alleen als dat in de tekst staat)',
    '',
    'Ingrediënten',
    '- één ingrediënt per regel, met hoeveelheid en eenheid',
    '',
    'Bereiding',
    '1. één stap per regel, genummerd',
    '',
    'Regels: verzin niets, laat niets weg en pas geen hoeveelheden aan. Staat iets er niet, laat het dan leeg. Herstel alleen duidelijke leesfouten uit de scan en geef geen uitleg, alleen het recept.',
    '',
    'Recept:',
    ''
  ].join('\n');

  function aiHelper() {
    var shown = h('textarea', { rows: 8, readonly: true, hidden: true, value: AI_PROMPT, 'aria-label': 'Opdracht voor een AI-tool' });
    var btn = h('button', { class: 'secondary', onclick: function () {
      var done = function () { toast('Opdracht gekopieerd. Plak hem in je AI-tool en zet de recepttekst eronder.'); };
      var fallback = function () {
        shown.hidden = false; shown.focus(); shown.select();
        toast('Kopieer de opdracht hieronder zelf.', true);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(AI_PROMPT).then(done, fallback);
      else fallback();
    } }, 'Kopieer opdracht voor AI');
    return h('details', null,
      h('summary', null, 'Eerst door een AI-tool laten schikken?'),
      h('p', { class: 'small muted' }, 'Staat de tekst rommelig, bijvoorbeeld na een scan? Plak hem dan eerst in een AI-tool (zoals Claude of ChatGPT) met deze opdracht. Het resultaat plak je hieronder. Controleer daarna de hoeveelheden: een AI kan bij een slechte scan een getal verkeerd lezen.'),
      btn, shown);
  }

  function viewAdd() {
    var myToken = renderToken;
    var photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
    var area = h('textarea', { rows: 12, placeholder: 'Plak of scan hier de tekst van het recept.\nZet de naam van het recept op de eerste regel.', value: state.raw, 'aria-label': 'Tekst van het recept' });
    var urlIn = h('input', { type: 'url', placeholder: 'https://... (mag leeg)', value: (state.draft && state.draft.sourceUrl) || '', 'aria-label': 'Link naar de bron' });
    var status = h('div', { 'aria-live': 'polite' });
    var next = h('button', { onclick: proceed }, 'Verder');
    area.addEventListener('input', function () { state.raw = area.value; next.disabled = !area.value.trim(); });
    next.disabled = !area.value.trim();

    function proceed() {
      var parsed = parseRecipe(area.value);
      parsed.sourceUrl = safeUrl(urlIn.value.trim());
      state.raw = area.value;
      state.draft = parsed;
      go('#/edit/new');
    }
    photoInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(photoInput.files || []);
      photoInput.value = '';
      scanImages(files);
    });
    function scanImages(files) {
      if (!files.length) return;
      var bar = h('div', null), label = h('p', { class: 'small muted' }, 'Scanner voorbereiden');
      var fill = h('div', null);
      bar.appendChild(h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Voortgang scannen' }, fill));
      status.textContent = ''; status.appendChild(bar); status.appendChild(label);
      scanFiles(files, function (frac, txt) { fill.style.width = Math.round(frac * 100) + '%'; label.textContent = txt + '...'; })
        .then(function (text) {
          status.textContent = '';
          if (!text.trim()) return toast('Er is geen tekst gevonden. Probeer een scherpere foto met goed licht.', true);
          area.value = (area.value.trim() ? area.value.trim() + '\n\n' : '') + text.trim();
          area.dispatchEvent(new Event('input'));
          status.appendChild(h('div', { class: 'banner' }, 'Klaar. Lees de tekst na en verbeter fouten voordat je op Verder tikt. Handgeschreven tekst wordt minder goed herkend dan gedrukte tekst.'));
          area.focus();
        })
        .catch(function (e) { status.textContent = ''; toast(e.message || 'Scannen is niet gelukt.', true); });
    }
    hooks.pending = { token: myToken, fn: scanImages };

    return [
      h('div', { class: 'topbar' }, h('button', { class: 'link', onclick: function () { go('#/'); } }, '← Terug')),
      h('h1', null, 'Recept toevoegen'),
      h('p', { class: 'muted' }, 'Kies hoe je het recept invoert. Daarna kun je alles nog aanpassen.'),
      h('div', { class: 'optionrow' },
        h('button', { class: 'option', onclick: function () { photoInput.click(); } },
          h('span', { class: 'ico', 'aria-hidden': 'true' }, '📷'), 'Foto scannen', h('span', { class: 'sub' }, 'Papier, tijdschrift of boek. Meerdere foto\'s kan ook. Je kunt ook een afbeelding plakken of hierheen slepen.')),
        h('button', { class: 'option', onclick: function () { state.draft = null; state.raw = ''; go('#/edit/new'); } },
          h('span', { class: 'ico', 'aria-hidden': 'true' }, '✍️'), 'Zelf typen', h('span', { class: 'sub' }, 'Leeg formulier invullen.'))),
      photoInput,
      status,
      h('h2', null, 'Tekst plakken'),
      h('p', { class: 'small muted' }, 'Kopieer de tekst van een website of uit een bericht en plak die hieronder. Op een iPhone kun je tekst ook buiten de app kopiëren: open de Camera-app, richt op het papier, tik op het Live Tekst-icoontje dat verschijnt en kies Kopieer alles. Plak de tekst daarna hier. Kopjes zoals "Ingrediënten" en "Bereiding" helpen de app de tekst netjes te verdelen.'),
      aiHelper(),
      area,
      h('label', { for: 'src-url' }, 'Link naar de bron ', h('span', { class: 'hint' }, '(als het van een website komt)')),
      (urlIn.id = 'src-url', urlIn),
      h('div', { class: 'row', style: 'margin-top:18px' }, next)
    ];
  }

  // ---------- routes ----------
  var renderToken = 0;
  function route() {
    var token = ++renderToken;
    hooks.image = null; hooks.pending = null;
    var hash = location.hash || '#/';
    var parts = hash.replace(/^#\/?/, '').split('/');
    var p;
    if (parts[0] === 'r' && parts[1]) p = viewDetail(decodeURIComponent(parts[1]));
    else if (parts[0] === 'edit' && parts[1]) p = viewEdit(decodeURIComponent(parts[1]));
    else if (parts[0] === 'add') p = Promise.resolve(viewAdd());
    else p = viewList();
    p.then(function (nodes) {
      if (token !== renderToken) return;
      hooks.image = (hooks.pending && hooks.pending.token === token) ? hooks.pending.fn : null;
      hooks.pending = null;
      $app.textContent = '';
      append($app, nodes);
      window.scrollTo(0, 0);
    }, function (e) {
      console.error(e);
      $app.textContent = '';
      append($app, [h('h1', null, 'Er ging iets mis'), h('p', null, 'De opslag op dit apparaat is niet bereikbaar. Sluit de app en open hem opnieuw.')]);
    });
  }
  window.addEventListener('hashchange', route);

  // ---------- opstarten ----------
  route();
  if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  // voor testen
  window.__recepten = { parseRecipe: parseRecipe, Store: Store };
})();
