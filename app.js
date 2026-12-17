(function () {
  'use strict';
  var K = window.KimayaBlog, $ = function (id) { return document.getElementById(id); };
  var chrome = null, cfg = null, posts = [], editing = null, saveTimer = null, ckTimer = null;
  var DEFAULT_CATS = ['Starting therapy', 'Understanding care', 'Pregnancy and new parents', 'Child and family', 'Relationships', 'Work and stress', 'Young adults', 'Queer-affirmative care', 'Loneliness', 'Calm and self-care', 'Inner work'];

  /* ---------- GitHub API ---------- */
  function b64FromBytes(bytes) { var s = '', i, n = 0x8000; for (i = 0; i < bytes.length; i += n) s += String.fromCharCode.apply(null, bytes.subarray(i, i + n)); return btoa(s); }
  function b64FromText(t) { return b64FromBytes(new TextEncoder().encode(t)); }
  function textFromB64(b) { var bin = atob(b.replace(/\n/g, '')), bytes = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder().decode(bytes); }
  function gh(method, path, body) {
    return fetch('https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + path, {
      method: method,
      headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store'
    }).then(function (r) {
      if (r.status === 404 && method === 'GET') return null;
      if (!r.ok) return r.text().then(function (t) { var e = new Error('GitHub said ' + r.status + (r.status === 401 ? ' (the token is not valid or has expired)' : r.status === 403 ? ' (the token does not have permission)' : '') + ' ' + t.slice(0, 160)); e.status = r.status; throw e; });
      return r.json();
    });
  }
  function readFile(path) {
    return gh('GET', '/contents/' + encodeURIComponent(path) + '?ref=' + encodeURIComponent(cfg.branch)).then(function (r) { return r && r.content ? textFromB64(r.content) : null; });
  }
  function listRoot() { return gh('GET', '/contents/?ref=' + encodeURIComponent(cfg.branch)).then(function (r) { return r || []; }); }
  // files: [{path, text?, b64?, remove?}]
  function commit(files, message) {
    var parent, baseTree;
    return gh('GET', '/git/ref/heads/' + encodeURIComponent(cfg.branch)).then(function (ref) {
      if (!ref) throw new Error('Branch "' + cfg.branch + '" was not found.');
      parent = ref.object.sha; return gh('GET', '/git/commits/' + parent);
    }).then(function (c) {
      baseTree = c.tree.sha;
      return Promise.all(files.map(function (f) {
        if (f.remove) return { path: f.path, mode: '100644', type: 'blob', sha: null };
        return gh('POST', '/git/blobs', { content: f.b64 || b64FromText(f.text), encoding: 'base64' }).then(function (b) { return { path: f.path, mode: '100644', type: 'blob', sha: b.sha }; });
      }));
    }).then(function (tree) { return gh('POST', '/git/trees', { base_tree: baseTree, tree: tree }); })
      .then(function (t) { return gh('POST', '/git/commits', { message: message, tree: t.sha, parents: [parent] }); })
      .then(function (c) { return gh('PATCH', '/git/refs/heads/' + encodeURIComponent(cfg.branch), { sha: c.sha }); });
  }

  /* ---------- views ---------- */
  function show(v) { var ab=$('actbar'); if(ab) ab.style.display = v==='v-edit' ? 'flex' : 'none'; ['v-connect', 'v-dash', 'v-edit'].forEach(function (x) { $(x).classList.toggle('hidden', x !== v); }); $('logout').classList.toggle('hidden', v === 'v-connect'); window.scrollTo(0, 0); }
  function msg(el, kind, text) { el.innerHTML = text ? '<div class="msg ' + kind + '">' + text + '</div>' : ''; }
  function esc(s) { return K.esc(s); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

  function loadChrome() { return chrome ? Promise.resolve() : fetch('chrome.json').then(function (r) { return r.json(); }).then(function (j) { chrome = j; }); }

  function connect(c) {
    cfg = c;
    return loadChrome().then(function () { return gh('GET', ''); }).then(function (r) {
      if (!r) throw new Error('Repository ' + c.owner + '/' + c.repo + ' was not found, or the token cannot see it.');
      if (r.permissions && !r.permissions.push) throw new Error('This token can read the repository but not write to it. Create it with "Contents: Read and write".');
      return readFile('posts.json');
    }).then(function (t) { posts = t ? JSON.parse(t) : []; });
  }

  $('c-go').onclick = function () {
    var c = { owner: $('c-owner').value.trim(), repo: $('c-repo').value.trim(), branch: $('c-branch').value.trim() || 'main', token: $('c-token').value.trim() };
    if (!c.token) { msg($('c-msg'), 'err', 'Paste your access token first.'); return; }
    $('c-go').disabled = true; msg($('c-msg'), 'info', 'Connecting...');
    connect(c).then(function () {
      var s = JSON.stringify(c); sessionStorage.setItem('kimaya_cfg', s);
      if ($('c-remember').checked) localStorage.setItem('kimaya_cfg', s); else localStorage.removeItem('kimaya_cfg');
      $('c-token').value = ''; msg($('c-msg'), '', ''); dash();
    }).catch(function (e) { msg($('c-msg'), 'err', esc(e.message)); }).then(function () { $('c-go').disabled = false; });
  };
  $('logout').onclick = function () { sessionStorage.removeItem('kimaya_cfg'); localStorage.removeItem('kimaya_cfg'); cfg = null; show('v-connect'); };

  /* ---------- dashboard ---------- */
  function dash() {
    show('v-dash');
    var sorted = K.sortPosts(posts);
    $('d-sub').textContent = sorted.length ? sorted.length + ' published. Changes go live about a minute or two after you publish.' : 'No blogs yet. Write your first one.';
    $('d-list').innerHTML = sorted.length ? sorted.map(function (p) {
      return '<div class="it"><div><div class="t">' + esc(p.title) + '</div><div class="muted">' + esc(p.category || '') + ' &middot; ' + K.humanDate(p.date) + ' &middot; <a href="https://kimaya.life/' + esc(p.slug) + '" target="_blank" rel="noopener">/' + esc(p.slug) + '</a></div></div><div class="btns"><button class="btn sec" data-edit="' + esc(p.slug) + '">Edit</button><button class="btn warn" data-del="' + esc(p.slug) + '">Delete</button></div></div>';
    }).join('') : '<div class="muted">Nothing here yet.</div>';
    msg($('d-msg'), '', '');
  }
  $('d-list').onclick = function (e) {
    var ed = e.target.getAttribute('data-edit'), de = e.target.getAttribute('data-del');
    if (ed) openEditor(ed);
    if (de && confirm('Delete "' + de + '" from the website? This cannot be undone (though GitHub keeps a history).')) del(de);
  };
  $('d-new').onclick = function () { openEditor(null); };
  $('d-rebuild').onclick = function () {
    if (!confirm('Rebuild every blog page with the latest site design? Use this after the header, footer or form has changed.')) return;
    $('d-rebuild').disabled = true; msg($('d-msg'), 'info', 'Rebuilding...');
    loadAllSrcs().then(function (srcs) {
      var files = [], entries = [];
      srcs.forEach(function (s) { var r = K.buildPost(s, { chrome: chrome, posts: posts }); files.push({ path: r.src.slug + '.html', text: r.html }); entries.push(r.entry); });
      posts = entries;
      files = files.concat(indexFiles());
      return commit(files, 'Rebuild blog pages');
    }).then(function () { msg($('d-msg'), 'okm', 'Done. All pages rebuilt. They will update on the site in a minute or two.'); })
      .catch(function (e) { msg($('d-msg'), 'err', esc(e.message)); }).then(function () { $('d-rebuild').disabled = false; });
  };
  function loadAllSrcs() {
    return listRoot().then(function (items) {
      var names = items.filter(function (f) { return /^blog-src-.+\.json$/.test(f.name); }).map(function (f) { return f.name; });
      return Promise.all(names.map(function (n) { return readFile(n).then(function (t) { return JSON.parse(t); }); }));
    });
  }
  function indexFiles() {
    var ctx = { chrome: chrome, posts: posts };
    return [{ path: 'posts.json', text: JSON.stringify(K.sortPosts(posts), null, 1) }, { path: 'blog.html', text: K.buildIndex(posts, ctx) },
      { path: 'sitemap.xml', text: K.buildSitemap(posts, ctx, today()) }, { path: 'robots.txt', text: K.buildRobots(ctx) }];
  }
  function del(slug) {
    msg($('d-msg'), 'info', 'Deleting...');
    posts = posts.filter(function (p) { return p.slug !== slug; });
    commit([{ path: slug + '.html', remove: true }, { path: 'blog-src-' + slug + '.json', remove: true }].concat(indexFiles()), 'Delete blog: ' + slug)
      .then(function () { dash(); msg($('d-msg'), 'okm', 'Deleted. It will disappear from the site in a minute or two.'); })
      .catch(function (e) { msg($('d-msg'), 'err', esc(e.message)); });
  }

  /* ---------- editor ---------- */
  var state = null; // editor state
  function blank() { return { title: '', slug: '', category: '', service: 'Not sure yet', date: today(), summary: '', keyword: '', author: '', authorRole: '', reviewer: '', reviewerRole: '', seoTitle: '', cover: null, bodyHtml: '', takeaways: [], faqs: [{ q: '', a: '' }, { q: '', a: '' }, { q: '', a: '' }], sources: [], relatedPosts: [], relatedServices: [], emergency: true, showOnHome: false }; }

  function openEditor(slug) {
    show('v-edit'); msg($('e-msg'), '', '');
    var p = slug ? readFile('blog-src-' + slug + '.json').then(function (t) { if (!t) throw new Error('Could not load that blog.'); return JSON.parse(t); }) : Promise.resolve(null);
    p.then(function (s) {
      editing = slug;
      if (s) state = s; else { var d = null; try { d = JSON.parse(localStorage.getItem('kimaya_draft') || 'null'); } catch (e) { } state = d && !d.slug_locked ? Object.assign(blank(), d) : blank(); if (d) msg($('e-msg'), 'info', 'Restored your unsaved draft.'); }
      fill();
    }).catch(function (e) { dash(); msg($('d-msg'), 'err', esc(e.message)); });
  }
  $('e-back').onclick = function () { if (!editing && !confirm('Go back? Your draft stays saved in this browser.')) return; dash(); };

  function fill() {
    $('e-h').textContent = editing ? 'Edit blog' : 'New blog';
    var cats = DEFAULT_CATS.concat(posts.map(function (p) { return p.category; })).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
    $('cats').innerHTML = cats.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('');
    $('f-service').innerHTML = chrome.serviceTags.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('');
    var m = { 'f-title': 'title', 'f-slug': 'slug', 'f-keyword': 'keyword', 'f-summary': 'summary', 'f-category': 'category', 'f-service': 'service', 'f-date': 'date', 'f-author': 'author', 'f-arole': 'authorRole', 'f-rev': 'reviewer', 'f-rrole': 'reviewerRole' };
    Object.keys(m).forEach(function (id) { $(id).value = state[m[id]] || ''; });
    delete $('f-slug').dataset.touched; $('f-slug').disabled = !!editing; $('h-slug').textContent = editing ? 'Fixed once published, so existing links keep working.' : 'Made from the title. You can change it before publishing.';
    $('ed').innerHTML = state.bodyHtml || ''; $('src').style.display = 'none'; $('ed').style.display = 'block';
    $('f-take').value = (state.takeaways || []).join('\n');
    $('f-emerg').checked = state.emergency !== false; $('f-home').checked = !!state.showOnHome;
    $('f-calt').value = state.cover ? (state.cover.alt || '') : '';
    coverPrev();
    renderFaqs(); renderSrcs(); renderRel();
    counts(); runCk();
  }
  function coverPrev() { var im = $('cover-prev'); if (state.cover && state.cover.src) { im.src = state.cover.src; im.style.display = 'block'; } else im.style.display = 'none'; }
  function renderFaqs() {
    $('faqs').innerHTML = (state.faqs || []).map(function (f, i) { return '<div class="rep faq"><input type="text" data-fq="' + i + '" placeholder="Question" value="' + esc(f.q) + '"><input type="text" data-fa="' + i + '" placeholder="Answer" value="' + esc(f.a) + '"><button class="btn warn" data-fx="' + i + '" style="padding:6px 12px">x</button></div>'; }).join('');
  }
  function renderSrcs() {
    $('srcs').innerHTML = (state.sources || []).map(function (f, i) { return '<div class="rep"><input type="text" data-st="' + i + '" placeholder="Name of the source" value="' + esc(f.title) + '"><input type="url" data-su="' + i + '" placeholder="https://..." value="' + esc(f.url) + '"><button class="btn warn" data-sx="' + i + '" style="padding:6px 12px">x</button></div>'; }).join('');
  }
  function renderRel() {
    $('rel-posts').innerHTML = posts.filter(function (p) { return p.slug !== editing; }).map(function (p) { return '<label><input type="checkbox" data-rp="' + esc(p.slug) + '"' + ((state.relatedPosts || []).indexOf(p.slug) >= 0 ? ' checked' : '') + '> ' + esc(p.title) + '</label>'; }).join('') || '<span class="muted">No other blogs yet.</span>';
    $('rel-svc').innerHTML = chrome.services.map(function (s) { return '<label><input type="checkbox" data-rs="' + esc(s.slug) + '"' + ((state.relatedServices || []).indexOf(s.slug) >= 0 ? ' checked' : '') + '> ' + esc(s.name) + '</label>'; }).join('');
  }
  $('faq-add').onclick = function () { collect(); state.faqs.push({ q: '', a: '' }); renderFaqs(); };
  $('src-add').onclick = function () { collect(); state.sources.push({ title: '', url: '' }); renderSrcs(); };
  $('faqs').onclick = function (e) { var i = e.target.getAttribute('data-fx'); if (i != null) { collect(); state.faqs.splice(+i, 1); renderFaqs(); changed(); } };
  $('srcs').onclick = function (e) { var i = e.target.getAttribute('data-sx'); if (i != null) { collect(); state.sources.splice(+i, 1); renderSrcs(); changed(); } };

  function bodyNow() { return $('src').style.display === 'block' ? $('src').value : $('ed').innerHTML; }
  function collect() {
    var g = function (id) { return $(id).value.trim(); };
    state.title = g('f-title'); state.keyword = g('f-keyword'); state.summary = g('f-summary'); state.category = g('f-category'); state.service = $('f-service').value; state.date = $('f-date').value || today();
    state.author = g('f-author'); state.authorRole = g('f-arole'); state.reviewer = g('f-rev'); state.reviewerRole = g('f-rrole');
    if (!editing) state.slug = K.slugify(g('f-slug') || state.title);
    state.takeaways = $('f-take').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    state.emergency = $('f-emerg').checked; state.showOnHome = $('f-home').checked;
    if (state.cover) state.cover.alt = g('f-calt');
    state.faqs = Array.prototype.map.call(document.querySelectorAll('[data-fq]'), function (el) { var i = el.getAttribute('data-fq'); return { q: el.value.trim(), a: document.querySelector('[data-fa="' + i + '"]').value.trim() }; });
    state.sources = Array.prototype.map.call(document.querySelectorAll('[data-st]'), function (el) { var i = el.getAttribute('data-st'); return { title: el.value.trim(), url: document.querySelector('[data-su="' + i + '"]').value.trim() }; });
    state.relatedPosts = Array.prototype.map.call(document.querySelectorAll('[data-rp]:checked'), function (el) { return el.getAttribute('data-rp'); });
    state.relatedServices = Array.prototype.map.call(document.querySelectorAll('[data-rs]:checked'), function (el) { return el.getAttribute('data-rs'); });
    state.bodyHtml = bodyNow();
    return state;
  }
  function counts() {
    $('n-title').textContent = $('f-title').value.length + ' / 60'; $('n-summary').textContent = $('f-summary').value.length + ' / 160';
  }
  function changed() {
    counts();
    clearTimeout(saveTimer); saveTimer = setTimeout(function () { collect(); if (!editing) { try { localStorage.setItem('kimaya_draft', JSON.stringify(Object.assign({}, state, { cover: null }))); } catch (e) { } } }, 800);
    clearTimeout(ckTimer); ckTimer = setTimeout(runCk, 500);
  }
  function runCk() {
    if (!state) return;
    collect();
    var items = K.analyze(state, { posts: posts, editing: !!editing });
    $('ck').innerHTML = items.map(function (i) { return '<li class="' + i.level + '">' + esc(i.text) + '</li>'; }).join('');
    if (!editing && !$('f-slug').dataset.touched) $('f-slug').value = K.slugify($('f-title').value);
  }
  ['f-title', 'f-keyword', 'f-summary', 'f-category', 'f-service', 'f-date', 'f-author', 'f-arole', 'f-rev', 'f-rrole', 'f-take', 'f-calt', 'f-emerg', 'f-home'].forEach(function (id) { $(id).addEventListener('input', changed); $(id).addEventListener('change', changed); });
  $('f-slug').addEventListener('input', function () { this.dataset.touched = '1'; this.value = this.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-'); changed(); });
  $('faqs').addEventListener('input', changed); $('srcs').addEventListener('input', changed); $('rel-posts').addEventListener('change', changed); $('rel-svc').addEventListener('change', changed);
  $('ed').addEventListener('input', changed); $('src').addEventListener('input', changed);

  /* ---------- rich text editor ---------- */
  function ex(c, v) { $('ed').focus(); document.execCommand(c, false, v); changed(); }
  function insertHtml(h) { $('ed').focus(); document.execCommand('insertHTML', false, h); changed(); }
  function imgToJpeg(file, w, h, crop) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () {
        var sw = im.naturalWidth, sh = im.naturalHeight, c = document.createElement('canvas'), ctx = c.getContext('2d');
        if (crop) {
          c.width = 1200; c.height = 630; var sc = Math.max(1200 / sw, 630 / sh), dw = sw * sc, dh = sh * sc;
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1200, 630); ctx.drawImage(im, (1200 - dw) / 2, (630 - dh) / 2, dw, dh);
        } else {
          var sc2 = Math.min(1, 1400 / sw); c.width = Math.round(sw * sc2); c.height = Math.round(sh * sc2);
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(im, 0, 0, c.width, c.height);
        }
        URL.revokeObjectURL(url); res({ src: c.toDataURL('image/jpeg', 0.82), w: c.width, h: c.height });
      };
      im.onerror = function () { rej(new Error('Could not read that image.')); }; im.src = url;
    });
  }
  function insertImageFile(file) {
    imgToJpeg(file, 0, 0, false).then(function (r) { insertHtml('<img src="' + r.src + '" alt="" width="' + r.w + '" height="' + r.h + '"><p><br></p>'); runCk(); })
      .catch(function (e) { msg($('e-msg'), 'err', esc(e.message)); });
  }
  $('tb').addEventListener('mousedown', function (e) { if (e.target.tagName === 'BUTTON') e.preventDefault(); });
  $('tb').onclick = function (e) {
    var c = e.target.getAttribute('data-c'); if (!c) return;
    if (c === 'h2' || c === 'h3' || c === 'p') ex('formatBlock', '<' + c + '>');
    else if (c === 'bold') ex('bold'); else if (c === 'italic') ex('italic');
    else if (c === 'ul') ex('insertUnorderedList'); else if (c === 'ol') ex('insertOrderedList');
    else if (c === 'quote') ex('formatBlock', '<blockquote>');
    else if (c === 'clear') { ex('removeFormat'); ex('formatBlock', '<p>'); }
    else if (c === 'link') { var u = prompt('Link address (https://... or /page-name for a page on this site):'); if (u) ex('createLink', u.trim()); }
    else if (c === 'image') $('img-file').click();
    else if (c === 'video') {
      var v = prompt('Paste the YouTube or Vimeo link:'); if (!v) return;
      var h = K.videoBlock(v, $('f-title').value || 'Video');
      if (!h) { msg($('e-msg'), 'err', 'That does not look like a YouTube or Vimeo link.'); return; } insertHtml(h + '<p><br></p>');
    } else if (c === 'html') {
      if ($('src').style.display === 'block') { $('ed').innerHTML = K.sanitize($('src').value); $('src').style.display = 'none'; $('ed').style.display = 'block'; }
      else { $('src').value = K.sanitize($('ed').innerHTML); $('ed').style.display = 'none'; $('src').style.display = 'block'; }
      changed();
    }
  };
  $('img-file').onchange = function () { if (this.files[0]) insertImageFile(this.files[0]); this.value = ''; };
  $('ed').addEventListener('paste', function (e) {
    var cd = e.clipboardData; if (!cd) return;
    var files = Array.prototype.filter.call(cd.files || [], function (f) { return /^image\//.test(f.type); });
    var html = cd.getData('text/html'), text = cd.getData('text/plain');
    if (html && /<[a-z][\s\S]*>/i.test(html)) { e.preventDefault(); insertHtml(K.sanitize(html)); }
    else if (files.length) { e.preventDefault(); insertImageFile(files[0]); }
    else if (text) { e.preventDefault(); insertHtml(text.split(/\n{2,}/).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('')); }
  });
  // selected image -> alt bar
  var selImg = null;
  $('ed').addEventListener('click', function (e) {
    if (selImg) selImg.classList.remove('sel');
    if (e.target.tagName === 'IMG') { selImg = e.target; selImg.classList.add('sel'); $('imgbar').style.display = 'flex'; $('img-alt').value = selImg.getAttribute('alt') || ''; }
    else { selImg = null; $('imgbar').style.display = 'none'; }
  });
  $('img-alt').addEventListener('input', function () { if (selImg) { selImg.setAttribute('alt', this.value); changed(); } });
  $('img-del').onclick = function () { if (selImg) { selImg.remove(); selImg = null; $('imgbar').style.display = 'none'; changed(); } };

  $('f-cover').onchange = function () {
    var f = this.files[0]; if (!f) return; var el = this;
    imgToJpeg(f, 0, 0, true).then(function (r) { state.cover = { src: r.src, alt: $('f-calt').value }; coverPrev(); changed(); }).catch(function (e) { msg($('e-msg'), 'err', esc(e.message)); });
    el.value = '';
  };

  /* ---------- preview + publish ---------- */
  function previewHtml() { collect(); if (!state.slug) state.slug = K.slugify(state.title) || 'preview'; return K.buildPost(state, { chrome: chrome, posts: posts }); }
  $('e-prev').onclick = function () {
    if (!state.title && !$('f-title').value) { msg($('e-msg'), 'err', 'Add a title first.'); return; }
    var r = previewHtml(); $('prev-f').srcdoc = r.html; $('prev').style.display = 'block';
  };
  $('prev-x').onclick = function () { $('prev').style.display = 'none'; };

  // turn data: images into files
  function extractImages(s, files) {
    var n = 0;
    function conv(src) {
      var m = /^data:image\/(jpeg|png|webp|gif);base64,(.+)$/.exec(src); if (!m) return src;
      n++; var ext = m[1] === 'jpeg' ? 'jpg' : m[1], name = 'blog-img-' + s.slug + '-' + Date.now().toString(36) + n + '.' + ext;
      files.push({ path: name, b64: m[2] }); return '/' + name;
    }
    s.bodyHtml = s.bodyHtml.replace(/(<img\b[^>]*\ssrc=")(data:image[^"]+)(")/g, function (a, p, d, q) { return p + conv(d) + q; });
    if (s.cover && s.cover.src && /^data:image/.test(s.cover.src)) {
      var mm = /^data:image\/jpeg;base64,(.+)$/.exec(s.cover.src);
      if (mm) { var cn = 'blog-img-' + s.slug + '-cover-' + Date.now().toString(36) + '.jpg'; files.push({ path: cn, b64: mm[1] }); s.cover = { src: '/' + cn, alt: s.cover.alt }; }
    }
  }

  $('e-pub').onclick = function () {
    collect();
    var s = K.resolveSrc(state);
    if (!s.title) return msg($('e-msg'), 'err', 'Add a title.');
    if (!K.stripTags(s.bodyHtml)) return msg($('e-msg'), 'err', 'The article is empty. Paste your blog into the editor.');
    if (!s.slug) return msg($('e-msg'), 'err', 'Add a web address.');
    if (!editing && posts.some(function (p) { return p.slug === s.slug; })) return msg($('e-msg'), 'err', 'A blog with this web address already exists. Change the web address.');
    if (!s.category) return msg($('e-msg'), 'err', 'Choose or type a category.');
    var items = K.analyze(state, { posts: posts, editing: !!editing }), bad = items.filter(function (i) { return i.level === 'bad'; });
    if (bad.length && !confirm('Fix these first?\n\n- ' + bad.map(function (b) { return b.text; }).join('\n- ') + '\n\nPress OK to publish anyway, Cancel to go back.')) return;
    if (!confirm((editing ? 'Update' : 'Publish') + ' "' + s.title + '" on kimaya.life?')) return;
    $('e-pub').disabled = true; msg($('e-msg'), 'info', 'Publishing...');
    var files = [];
    var work = JSON.parse(JSON.stringify(s));
    if (editing) work.updated = today(); else work.updated = work.date;
    extractImages(work, files);
    work.slug = s.slug;
    var r = K.buildPost(work, { chrome: chrome, posts: posts });
    var newPosts = posts.filter(function (p) { return p.slug !== r.entry.slug; }).concat([r.entry]);
    var prevPosts = posts; posts = newPosts;
    files.push({ path: r.src.slug + '.html', text: r.html }, { path: 'blog-src-' + r.src.slug + '.json', text: JSON.stringify(r.src, null, 1) });
    files = files.concat(indexFiles());
    commit(files, (editing ? 'Update blog: ' : 'Add blog: ') + r.src.slug).then(function () {
      editing = r.src.slug; state = r.src; localStorage.removeItem('kimaya_draft');
      msg($('e-msg'), 'okm', 'Published. It will be live in a minute or two at <a target="_blank" rel="noopener" href="https://kimaya.life/' + esc(r.src.slug) + '">kimaya.life/' + esc(r.src.slug) + '</a>.');
      $('f-slug').disabled = true;
    }).catch(function (e) { posts = prevPosts; msg($('e-msg'), 'err', 'Could not publish. ' + esc(e.message)); }).then(function () { $('e-pub').disabled = false; });
  };

  /* ---------- start ---------- */
  var saved = sessionStorage.getItem('kimaya_cfg') || localStorage.getItem('kimaya_cfg');
  if (saved) {
    var c; try { c = JSON.parse(saved); } catch (e) { c = null; }
    if (c) { show('v-dash'); $('d-sub').textContent = 'Connecting...'; connect(c).then(dash).catch(function () { show('v-connect'); }); }
    else show('v-connect');
  } else show('v-connect');
  window.__kimaya = { K: K, state: function () { return state; } };
})();
