/* Kimaya blog core: sanitise pasted HTML, build SEO article pages, blog index, sitemap.
   Runs in the browser (admin.kimaya.life) and in Node (Claude skill). No dependencies. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KimayaBlog = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var VOID = { br:1, hr:1, img:1, input:1, meta:1, link:1, source:1, col:1, wbr:1 };
  var DROP = { script:1, style:1, head:1, title:1, meta:1, link:1, noscript:1, svg:1, form:1, button:1, input:1, object:1, embed:1, video:1, audio:1, canvas:1, select:1, textarea:1 };
  var BLOCK_OPEN_CLOSES_P = { p:1, div:1, h1:1, h2:1, h3:1, h4:1, h5:1, h6:1, ul:1, ol:1, li:1, table:1, blockquote:1, figure:1, hr:1, section:1, article:1 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escText(s) { return String(s).replace(/&(?![a-zA-Z0-9#]{1,10};)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function slugify(t) {
    var s = String(t || '').toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (s.length > 70) s = s.slice(0, 70).replace(/-[^-]*$/, '');
    return s.replace(/-+$/, '');
  }
  function humanDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    if (!m) return '';
    return parseInt(m[3], 10) + ' ' + MONTHS[parseInt(m[2], 10) - 1] + ' ' + m[1];
  }
  function stripTags(h) {
    return String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  }
  function clip(s, n) {
    s = String(s || '').trim();
    if (s.length <= n) return s;
    var c = s.slice(0, n - 1).replace(/\s+\S*$/, '').replace(/[,;:.\-\s]+$/, '');
    return c + '…';
  }

  /* ---------- tiny HTML parser ---------- */
  function parseAttrs(s) {
    var o = {}, re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, m;
    while ((m = re.exec(s || ''))) o[m[1].toLowerCase()] = m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] != null ? m[4] : ''));
    return o;
  }
  function parse(html) {
    html = String(html || '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<!\[[\s\S]*?\]>/g, '')
      .replace(/<(script|style|head|title|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/​|﻿/g, '');
    var root = { tag: 'root', children: [] }, stack = [root];
    var re = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+|<)/g, m;
    function top() { return stack[stack.length - 1]; }
    while ((m = re.exec(html))) {
      if (m[4] !== undefined) { top().children.push({ text: m[4] }); continue; }
      var close = m[1] === '/', tag = m[2].toLowerCase(), attrs = parseAttrs(m[3]);
      if (close) {
        for (var i = stack.length - 1; i > 0; i--) { if (stack[i].tag === tag) { stack.length = i; break; } }
        continue;
      }
      if (BLOCK_OPEN_CLOSES_P[tag] && top().tag === 'p') stack.pop();
      if (tag === 'li' && top().tag === 'li') stack.pop();
      var node = { tag: tag, attrs: attrs, children: [] };
      top().children.push(node);
      if (!VOID[tag] && !/\/\s*$/.test(m[3])) stack.push(node);
    }
    return root;
  }

  /* ---------- sanitiser ---------- */
  function styleFlags(st) {
    st = (st || '').toLowerCase();
    var w = /font-weight\s*:\s*(\w+)/.exec(st), b = false;
    if (w) b = (w[1] === 'bold' || w[1] === 'bolder' || parseInt(w[1], 10) >= 600);
    return { bold: b, italic: /font-style\s*:\s*italic/.test(st) };
  }
  function safeHref(h) {
    h = (h || '').trim();
    if (/^(https?:|mailto:|tel:)/i.test(h)) return h;
    if (/^(\/|#)/.test(h) && !/^\/\//.test(h)) return h;
    return '';
  }
  function embedUrl(src) {
    var m = /^(?:https?:)?\/\/(?:www\.)?(youtube\.com|youtube-nocookie\.com)\/embed\/([A-Za-z0-9_-]{6,20})/.exec(src || '');
    if (m) return 'https://www.youtube-nocookie.com/embed/' + m[2];
    m = /^(?:https?:)?\/\/player\.vimeo\.com\/video\/(\d{5,12})/.exec(src || '');
    if (m) return 'https://player.vimeo.com/video/' + m[1];
    return '';
  }
  function youtubeIdFromUrl(u) {
    var m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/)|youtube-nocookie\.com\/embed\/)([A-Za-z0-9_-]{6,20})/.exec(u || '');
    return m ? m[1] : '';
  }
  function vimeoIdFromUrl(u) {
    var m = /vimeo\.com\/(?:video\/)?(\d{5,12})/.exec(u || '');
    return m ? m[1] : '';
  }
  function videoBlock(url, title) {
    var y = youtubeIdFromUrl(url), v = vimeoIdFromUrl(url);
    var src = y ? 'https://www.youtube-nocookie.com/embed/' + y : (v ? 'https://player.vimeo.com/video/' + v : '');
    if (!src) return '';
    return '<div class="video"><iframe src="' + src + '" title="' + esc(title || 'Video') + '" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>';
  }

  var BLOCKISH = { p:1, div:1, h1:1, h2:1, h3:1, h4:1, h5:1, h6:1, ul:1, ol:1, li:1, table:1, blockquote:1, figure:1, iframe:1, img:1, hr:1 };
  function hasBlock(n) {
    return (n.children || []).some(function (c) { return c.tag && (BLOCKISH[c.tag] || hasBlock(c)); });
  }

  function sanitize(html) {
    var root = parse(html);

    function inline(nodes, st) {
      var out = '';
      nodes.forEach(function (n) {
        if (n.text !== undefined) {
          var t = n.text.replace(/&nbsp;| /g, ' ').replace(/[ \t\r\n]+/g, ' ');
          out += escText(t);
          return;
        }
        var tag = n.tag;
        if (DROP[tag]) return;
        if (tag === 'br') { out += '<br>'; return; }
        var inner;
        if (tag === 'strong' || tag === 'b') {
          if (/font-weight\s*:\s*(normal|400)/i.test(n.attrs.style || '')) return void (out += inline(n.children, st));
          inner = inline(n.children, st); out += st.strong ? inner : (stripTags(inner) ? '<strong>' + inner + '</strong>' : inner); return;
        }
        if (tag === 'em' || tag === 'i') { inner = inline(n.children, st); out += stripTags(inner) ? '<em>' + inner + '</em>' : inner; return; }
        if (tag === 'a') {
          var href = safeHref(n.attrs.href);
          inner = inline(n.children, st);
          if (!href || !stripTags(inner)) { out += inner; return; }
          var ext = /^https?:/i.test(href) && !/^https?:\/\/(www\.)?kimaya\.life/i.test(href);
          out += '<a href="' + esc(href.replace(/^https?:\/\/(www\.)?kimaya\.life/i, '') || '/') + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + inner + '</a>';
          return;
        }
        if (tag === 'span' || tag === 'font' || tag === 'u' || tag === 'mark' || tag === 'small' || tag === 'sup' || tag === 'sub') {
          var f = styleFlags(n.attrs.style);
          inner = inline(n.children, st);
          if (!stripTags(inner)) { out += inner; return; }
          if (f.italic) inner = '<em>' + inner + '</em>';
          if (f.bold && !st.strong) inner = '<strong>' + inner + '</strong>';
          out += inner; return;
        }
        // any other element met inside inline content: flatten with a space
        out += inline(n.children, st) + ' ';
      });
      return out;
    }

    function listItem(n) {
      var out = '', buf = [];
      function flush() {
        var t = inline(buf, {}); buf = [];
        if (stripTags(t) || /<br>/.test(t)) out += t.trim();
      }
      n.children.forEach(function (c) {
        if (c.tag === 'ul' || c.tag === 'ol') { flush(); out += block([c]); }
        else if (c.tag === 'p' || c.tag === 'div') { flush(); buf = buf.concat(c.children); buf.push({ text: ' ' }); }
        else buf.push(c);
      });
      flush();
      return out;
    }

    function table(n) {
      var rows = [];
      (function walk(x) {
        x.children.forEach(function (c) {
          if (c.tag === 'tr') rows.push(c);
          else if (c.children && (c.tag === 'thead' || c.tag === 'tbody' || c.tag === 'tfoot')) walk(c);
        });
      })(n);
      if (!rows.length) return '';
      function cells(r) { return r.children.filter(function (c) { return c.tag === 'td' || c.tag === 'th'; }); }
      var first = cells(rows[0]);
      var hasHead = first.length && first.every(function (c) { return c.tag === 'th'; });
      var labels = hasHead ? first.map(function (c) { return stripTags(inline(c.children, { strong: 1 })); }) : [];
      var out = '<div class="tw"><table>';
      rows.forEach(function (r, ri) {
        var cs = cells(r);
        if (!cs.length) return;
        if (hasHead && ri === 0) {
          out += '<thead><tr>' + cs.map(function (c) { return '<th>' + inline(c.children, { strong: 1 }).trim() + '</th>'; }).join('') + '</tr></thead><tbody>';
        } else {
          if (!hasHead && ri === 0) out += '<tbody>';
          out += '<tr>' + cs.map(function (c, i) {
            return '<td' + (labels[i] ? ' data-label="' + esc(labels[i]) + '"' : '') + '>' + inline(c.children, {}).trim() + '</td>';
          }).join('') + '</tr>';
        }
      });
      return out + '</tbody></table></div>';
    }

    function block(nodes) {
      var out = '', buf = [];
      function flush() {
        if (!buf.length) return;
        var t = inline(buf, {}).trim(); buf = [];
        if (stripTags(t)) out += '<p>' + t + '</p>';
      }
      nodes.forEach(function (n) {
        if (n.text !== undefined) { buf.push(n); return; }
        var tag = n.tag;
        if (DROP[tag]) return;
        if (/^h[1-6]$/.test(tag)) {
          flush();
          var lvl = tag === 'h1' || tag === 'h2' ? 'h2' : (tag === 'h3' ? 'h3' : 'h4');
          var t = inline(n.children, { strong: 1 }).trim();
          if (stripTags(t)) out += '<' + lvl + '>' + t + '</' + lvl + '>';
          return;
        }
        if (tag === 'p') { flush(); var pt = inline(n.children, {}).trim(); if (stripTags(pt) || /<img/.test(pt)) out += '<p>' + pt + '</p>'; return; }
        if (tag === 'ul' || tag === 'ol') {
          flush();
          var items = n.children.filter(function (c) { return c.tag === 'li'; }).map(function (li) { var x = listItem(li); return stripTags(x) ? '<li>' + x + '</li>' : ''; }).join('');
          if (items) out += '<' + tag + '>' + items + '</' + tag + '>';
          return;
        }
        if (tag === 'blockquote') { flush(); var q = block(n.children); if (q) out += '<blockquote>' + q + '</blockquote>'; return; }
        if (tag === 'table') { flush(); out += table(n); return; }
        if (tag === 'hr') { flush(); out += '<hr>'; return; }
        if (tag === 'img') {
          flush();
          var src = (n.attrs.src || '').trim();
          if (!(/^https:\/\//i.test(src) || /^\/[^/]/.test(src) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src))) return;
          var a = '<img src="' + esc(src) + '" alt="' + esc(n.attrs.alt || '') + '"';
          if (/^\d{2,4}$/.test(n.attrs.width || '') && /^\d{2,4}$/.test(n.attrs.height || '')) a += ' width="' + n.attrs.width + '" height="' + n.attrs.height + '"';
          out += a + ' loading="lazy" decoding="async">';
          return;
        }
        if (tag === 'iframe') {
          flush();
          var e = embedUrl(n.attrs.src);
          if (e) out += videoBlock(e, n.attrs.title);
          return;
        }
        if (tag === 'figure') {
          flush();
          var cap = '', rest = [];
          n.children.forEach(function (c) { if (c.tag === 'figcaption') cap = inline(c.children, {}).trim(); else rest.push(c); });
          var inner = block(rest);
          if (inner) out += '<figure>' + inner + (cap ? '<figcaption>' + cap + '</figcaption>' : '') + '</figure>';
          return;
        }
        if (tag === 'li') { flush(); var lx = listItem(n); if (stripTags(lx)) out += '<ul><li>' + lx + '</li></ul>'; return; }
        // containers: div, section, body, html, main, article ...
        if (n.children && ['div', 'section', 'article', 'main', 'body', 'html', 'center', 'header', 'footer', 'nav', 'aside', 'tbody', 'thead', 'tr', 'td', 'th'].indexOf(tag) >= 0) {
          flush(); out += block(n.children); return;
        }
        if (hasBlock(n)) { flush(); out += block(n.children); return; }
        buf.push(n); // inline element (strong, em, a, span...)
      });
      flush();
      return out;
    }

    var out = block(root.children);
    out = out.replace(/<\/strong>(\s*)<strong>/g, '$1').replace(/<\/em>(\s*)<em>/g, '$1')
      .replace(/<p>\s*(<br>\s*)*<\/p>/g, '').replace(/<p>\s*<\/p>/g, '')
      .replace(/<(strong|em)>\s*<\/\1>/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/(<\/(?:p|h2|h3|h4|ul|ol|li|table|blockquote|figure|div)>)(?=<)/g, '$1\n');
    return out.trim();
  }

  /* ---------- analysis ---------- */
  function headings(html) {
    var re = /<h2>([\s\S]*?)<\/h2>/g, m, list = [], used = {};
    while ((m = re.exec(html))) {
      var text = stripTags(m[1]), id = slugify(text).slice(0, 40) || 'section', base = id, n = 2;
      while (used[id]) id = base + '-' + (n++);
      used[id] = 1; list.push({ id: id, text: text, raw: m[0] });
    }
    return list;
  }
  function addIds(html) {
    var hs = headings(html), i = 0;
    return html.replace(/<h2>/g, function () { var h = hs[i++]; return '<h2 id="' + h.id + '">'; });
  }
  function videosIn(html) {
    var ids = [], re = /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]+)"/g, m;
    while ((m = re.exec(html))) ids.push(m[1]);
    return ids;
  }
  function firstParagraph(html) {
    var m = /<p>([\s\S]*?)<\/p>/.exec(html);
    return m ? stripTags(m[1]) : '';
  }
  function wordCount(html) { var t = stripTags(html); return t ? t.split(/\s+/).length : 0; }

  function resolveSrc(src) {
    var s = Object.assign({}, src);
    s.title = (s.title || '').trim();
    s.slug = slugify(s.slug || s.title);
    s.bodyHtml = sanitize(s.bodyHtml || '');
    s.date = s.date || new Date().toISOString().slice(0, 10);
    s.updated = s.updated || s.date;
    s.takeaways = (s.takeaways || []).map(function (x) { return String(x).trim(); }).filter(Boolean);
    s.faqs = (s.faqs || []).filter(function (f) { return f && f.q && f.a && String(f.q).trim() && String(f.a).trim(); });
    s.sources = (s.sources || []).filter(function (f) { return f && f.url && /^https?:\/\//i.test(f.url); });
    s.service = s.service || 'Not sure yet';
    return s;
  }

  function analyze(src0, ctx) {
    var s = resolveSrc(src0), items = [];
    function add(level, text) { items.push({ level: level, text: text }); }
    var body = s.bodyHtml, words = wordCount(body);
    var full = (s.seoTitle || s.title);
    var t = full.length;
    if (!t) add('bad', 'Add a title.');
    else if (t < 30) add('warn', 'Title is short (' + t + ' characters). Aim for 30 to 60 so it reads well in Google.');
    else if (t > 60) add('warn', 'Title is ' + t + ' characters. Google may cut it off after about 60. Add a shorter "SEO title" if needed.');
    else add('ok', 'Title length is good (' + t + ').');
    var desc = s.summary || clip(firstParagraph(body), 155);
    if (!s.summary) add('warn', 'No summary written. I will use the first paragraph. Better: write a 120 to 160 character summary.');
    else if (s.summary.length < 120 || s.summary.length > 160) add('warn', 'Summary is ' + s.summary.length + ' characters. Aim for 120 to 160.');
    else add('ok', 'Summary length is good (' + s.summary.length + ').');
    if (s.slug.length > 60) add('warn', 'Web address is long. Shorter addresses are easier to share.'); else if (s.slug) add('ok', 'Web address: /' + s.slug);
    if (words < 400) add('bad', 'Only ' + words + ' words. Short pages rarely rank. Aim for 800 or more.');
    else if (words < 800) add('warn', words + ' words. Fine to publish, but 800 or more usually ranks better on competitive topics.');
    else add('ok', words + ' words.');
    var hs = headings(body);
    if (hs.length < 3) add('warn', 'Only ' + hs.length + ' section headings (Heading 2). Use 3 or more so readers and Google can scan the page.'); else add('ok', hs.length + ' section headings.');
    var k = (s.keyword || '').toLowerCase().trim();
    if (!k) add('warn', 'No focus keyword. Add the phrase you want to rank for.');
    else {
      var first100 = stripTags(body).split(/\s+/).slice(0, 100).join(' ').toLowerCase();
      add(s.title.toLowerCase().indexOf(k) >= 0 ? 'ok' : 'warn', s.title.toLowerCase().indexOf(k) >= 0 ? 'Keyword is in the title.' : 'Keyword is not in the title.');
      add(desc.toLowerCase().indexOf(k) >= 0 ? 'ok' : 'warn', desc.toLowerCase().indexOf(k) >= 0 ? 'Keyword is in the summary.' : 'Keyword is not in the summary.');
      add(first100.indexOf(k) >= 0 ? 'ok' : 'warn', first100.indexOf(k) >= 0 ? 'Keyword is in the first 100 words.' : 'Keyword is not in the first 100 words.');
      var inH = hs.some(function (h) { return h.text.toLowerCase().indexOf(k) >= 0; });
      add(inH ? 'ok' : 'warn', inH ? 'Keyword is in a section heading.' : 'Keyword is not in any section heading.');
    }
    var imgs = body.match(/<img [^>]*>/g) || [], noAlt = imgs.filter(function (i) { return !/alt="[^"]+"/.test(i); }).length;
    if (noAlt) add('bad', noAlt + ' image(s) have no description (alt text). Click the image in the editor to add it.'); else if (imgs.length) add('ok', 'All images have alt text.');
    var ext = imgs.filter(function (i) { return /src="https:\/\//.test(i) && !/kimaya\.life/.test(i); }).length;
    if (ext) add('warn', ext + ' image(s) are hosted on other sites and may disappear. Upload them with the Image button instead.');
    var internal = (body.match(/<a href="\/[^"]*"/g) || []).length;
    add(internal ? 'ok' : 'warn', internal ? internal + ' link(s) to other Kimaya pages in the text.' : 'No links to other Kimaya pages in the text. Related links are added below the article automatically, but 1 or 2 in the text help.');
    add(s.sources.length ? 'ok' : 'warn', s.sources.length ? s.sources.length + ' source(s) listed.' : 'No sources listed. Add them for any health claims.');
    add(s.faqs.length >= 3 ? 'ok' : 'warn', s.faqs.length >= 3 ? s.faqs.length + ' FAQs.' : 'Add 3 or more FAQs. They can appear in Google results.');
    add(s.takeaways.length >= 3 ? 'ok' : 'warn', s.takeaways.length >= 3 ? 'Key takeaways added.' : 'Add 3 or more key takeaways.');
    add(s.cover && s.cover.src ? (s.cover.alt ? 'ok' : 'bad') : 'warn', s.cover && s.cover.src ? (s.cover.alt ? 'Cover image added.' : 'Cover image needs alt text.') : 'No cover image. It improves how the link looks when shared.');
    add(s.author ? 'ok' : 'bad', s.author ? 'Author named.' : 'Add the author name.');
    add(s.reviewer ? 'ok' : 'warn', s.reviewer ? 'Reviewer named.' : 'No clinical reviewer named. For health topics this builds trust.');
    if (ctx && ctx.posts && s.slug && ctx.posts.some(function (p) { return p.slug === s.slug && !ctx.editing; })) add('bad', 'A post with this web address already exists.');
    return items;
  }

  /* ---------- page builders ---------- */
  function metaBlock(c, o) {
    var t = esc(o.title), d = esc(o.desc), img = o.image || c.ogDefault;
    return '<title>' + t + '</title>\n<meta name="description" content="' + d + '">\n<link rel="canonical" href="' + c.site + o.path + '">\n' +
      (o.noindex ? '<meta name="robots" content="noindex">\n' : '<meta name="robots" content="index,follow,max-image-preview:large">\n') +
      '<meta property="og:type" content="' + (o.article ? 'article' : 'website') + '">\n' +
      (o.article ? '<meta property="article:published_time" content="' + o.published + '"><meta property="article:modified_time" content="' + o.modified + '"><meta property="article:section" content="' + esc(o.section) + '">\n' : '') +
      '<meta property="og:site_name" content="Kimaya">\n<meta property="og:title" content="' + t + '">\n<meta property="og:description" content="' + d + '">\n<meta property="og:url" content="' + c.site + o.path + '">\n<meta property="og:image" content="' + img + '">\n' +
      '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta property="og:locale" content="en_IN">\n' +
      '<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:title" content="' + t + '">\n<meta name="twitter:description" content="' + d + '">\n<meta name="twitter:image" content="' + img + '">\n<meta name="theme-color" content="#46583F">\n';
  }
  function ldTag(o) { return '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>'; }
  function head(c, metaHtml, ld) {
    return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' + metaHtml +
      '<link rel="icon" href="' + c.fav + '">\n<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap">\n<style>' + c.css + '</style>\n' +
      (ld || []).map(ldTag).join('') + '\n</head>\n<body>\n';
  }
  function absImg(c, u) { return /^https?:/.test(u) ? u : c.site + u; }
  function serviceSlug(c, tag) { var m = c.services.filter(function (s) { return s.name === tag; })[0]; return m ? m.slug : null; }

  function buildPost(src0, ctx) {
    var c = ctx.chrome, s = resolveSrc(src0), posts = (ctx.posts || []).filter(function (p) { return p.slug !== s.slug; });
    var path = '/' + s.slug;
    var words = wordCount(s.bodyHtml), minutes = Math.max(1, Math.round(words / 200));
    var desc = s.summary || clip(firstParagraph(s.bodyHtml), 155);
    var seoT = (s.seoTitle || s.title) + ' | Kimaya';
    var cover = s.cover && s.cover.src ? s.cover : null;
    var image = cover ? absImg(c, cover.src) : c.ogDefault;
    var hs = headings(s.bodyHtml), body = addIds(s.bodyHtml);
    var ctaHtml = '<div class="inline"><b>Would it help to talk it through?</b><a class="btn" href="#talk">Request a call back</a></div>';
    var parts = body.split(/(?=<h2 )/);
    if (parts.length >= 4) { parts.splice(3, 0, ctaHtml); body = parts.join(''); } else body += ctaHtml;

    var vids = videosIn(s.bodyHtml);
    var author = s.author ? { '@type': 'Person', name: s.author } : { '@type': 'Organization', name: 'Kimaya', url: c.site + '/' };
    var article = { '@context': 'https://schema.org', '@type': 'BlogPosting', headline: s.title, description: desc, image: [image], datePublished: s.date, dateModified: s.updated,
      inLanguage: 'en-IN', wordCount: words, articleSection: s.category || 'Blog', mainEntityOfPage: c.site + path, author: author,
      publisher: { '@type': 'Organization', name: 'Kimaya', url: c.site + '/' } };
    if (s.keyword) article.keywords = s.keyword;
    if (s.reviewer) article.reviewedBy = { '@type': 'Person', name: s.reviewer };
    var ld = [article,
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: c.site + '/' }, { '@type': 'ListItem', position: 2, name: 'Blog', item: c.site + '/blog' },
        { '@type': 'ListItem', position: 3, name: s.title, item: c.site + path }] }];
    if (s.faqs.length) ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: s.faqs.map(function (f) { return { '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }; }) });
    vids.forEach(function (id) {
      ld.push({ '@context': 'https://schema.org', '@type': 'VideoObject', name: s.title, description: desc, thumbnailUrl: ['https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'], uploadDate: s.date, embedUrl: 'https://www.youtube-nocookie.com/embed/' + id });
    });

    var toc = hs.map(function (h) { return '<li><a href="#' + h.id + '">' + esc(h.text) + '</a></li>'; }).join('') + (s.faqs.length ? '<li><a href="#faq">Common questions</a></li>' : '');
    var tk = s.takeaways.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var faq = s.faqs.map(function (f) { return '<details><summary>' + esc(f.q) + '</summary><p>' + esc(f.a) + '</p></details>'; }).join('');
    var srcs = s.sources.map(function (x) { return '<li><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title || x.url) + '</a></li>'; }).join('');

    // related
    var rel = [];
    var chosen = (s.relatedPosts || []).map(function (sl) { return posts.filter(function (p) { return p.slug === sl; })[0]; }).filter(Boolean);
    if (!chosen.length) chosen = posts.filter(function (p) { return p.category === s.category; }).concat(posts.filter(function (p) { return p.category !== s.category; })).slice(0, 2);
    chosen.forEach(function (p) { rel.push('<a href="/' + p.slug + '"><b>' + esc(p.title) + '</b><span>' + esc(p.excerpt || '') + '</span></a>'); });
    var svcs = (s.relatedServices && s.relatedServices.length) ? s.relatedServices.slice() : [];
    if (!svcs.length) { var t = serviceSlug(c, s.service); if (t) svcs.push(t); svcs.push('individual-therapy'); }
    svcs.filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 3).forEach(function (sl) {
      var sv = c.services.filter(function (x) { return x.slug === sl; })[0];
      if (sv) rel.push('<a href="/' + sv.slug + '"><b>' + esc(sv.name) + '</b><span>' + esc(sv.lead) + '</span></a>');
    });

    var by = [];
    if (s.author) by.push('By ' + esc(s.author) + (s.authorRole ? ', ' + esc(s.authorRole) : ''));
    else by.push('By the Kimaya team');
    if (s.reviewer) by.push('Reviewed by ' + esc(s.reviewer) + (s.reviewerRole ? ', ' + esc(s.reviewerRole) : ''));
    by.push('Updated ' + humanDate(s.updated)); by.push(minutes + ' min read');
    var emerg = s.emergency !== false ? ' If you are in crisis or in danger, please call the emergency number 112, or Tele-MANAS on 14416 (free, open at all hours).' : '';
    var form = c.formHtml.replace(/%SVC%/g, esc(s.service));

    var html = head(c, metaBlock(c, { title: seoT, desc: desc, path: path, article: true, published: s.date, modified: s.updated, section: s.category || 'Blog', image: image }), ld) +
      c.headerPost + '\n<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/blog">Blog</a> / ' + esc(s.title) + '</nav>\n' +
      '<main><div class="post">\n<article class="art">\n' +
      (s.category ? '<div class="eyebrow" style="font-size:13px;letter-spacing:3px;text-transform:uppercase;font-weight:700;color:#55634F;margin-bottom:10px">' + esc(s.category) + '</div>\n' : '') +
      '<h1>' + esc(s.title) + '</h1>\n<div class="byline">' + by.join(' &nbsp;&middot;&nbsp; ') + '</div>\n' +
      (cover ? '<img class="cover" src="' + esc(cover.src) + '" alt="' + esc(cover.alt || '') + '" width="1200" height="630" fetchpriority="high">\n' : '') +
      (s.intro ? '<p class="learn">' + esc(s.intro) + '</p>\n' : '') +
      (tk ? '<div class="takeaways"><h2>Key takeaways</h2><ul>' + tk + '</ul></div>\n' : '') +
      (toc ? '<nav class="toc" aria-label="In this article"><b>In this article</b><ol>' + toc + '</ol></nav>\n' : '') +
      body + '\n' +
      (faq ? '<h2 id="faq">Common questions</h2>' + faq + '\n' : '') +
      (srcs ? '<h2 id="sources">Sources</h2><ul class="src">' + srcs + '</ul>\n' : '') +
      (s.author ? '<div class="authorbox"><p><b>' + esc(s.author) + '</b>' + (s.authorRole ? ', ' + esc(s.authorRole) : '') + (s.reviewer ? '<br>Reviewed by ' + esc(s.reviewer) + (s.reviewerRole ? ', ' + esc(s.reviewerRole) : '') : '') + '</p></div>\n' : '') +
      '<div class="disc"><p>This article is general information, not medical advice or a diagnosis, and it can\'t replace a conversation with a doctor or mental health professional.' + emerg + '</p></div>\n' +
      (rel.length ? '<h2>Keep reading</h2><div class="rel">' + rel.join('') + '</div>\n' : '') +
      '</article>\n<aside class="aside"><div class="formcard" id="talk"><h2>Request a call back</h2>' + form + '</div>\n' +
      '<div class="mini">Prefer to talk now? <a href="tel:+919334128493">Call +91 93341 28493</a><a href="' + c.waUrl + '" target="_blank" rel="noopener">Message us on WhatsApp</a></div></aside>\n</div></main>\n' +
      c.footer + '\n' + c.fab + c.barTalk + '\n<script>' + c.formJs + '</script>\n</body>\n</html>\n';

    var entry = { slug: s.slug, title: s.title, category: s.category || '', service: s.service, date: s.date, updated: s.updated, minutes: minutes, showOnHome: !!s.showOnHome,
      excerpt: clip(s.summary || firstParagraph(s.bodyHtml), 140), cover: cover ? cover.src : '', coverAlt: cover ? (cover.alt || '') : '' };
    return { html: html, entry: entry, src: s };
  }

  function sortPosts(list) {
    return list.slice().sort(function (a, b) { return (b.date || '').localeCompare(a.date || '') || a.slug.localeCompare(b.slug); });
  }

  function buildIndex(posts0, ctx) {
    var c = ctx.chrome, posts = sortPosts(posts0);
    var desc = 'Plain-language articles from Kimaya on therapy, counselling, parenting, stress and finding calm. Read, reflect, breathe.';
    var ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Kimaya blog', url: c.site + '/blog', description: desc,
      mainEntity: { '@type': 'ItemList', itemListElement: posts.map(function (p, i) { return { '@type': 'ListItem', position: i + 1, url: c.site + '/' + p.slug, name: p.title }; }) } },
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: c.site + '/' }, { '@type': 'ListItem', position: 2, name: 'Blog', item: c.site + '/blog' }] }];
    var cats = [];
    posts.forEach(function (p) { if (p.category && cats.indexOf(p.category) < 0) cats.push(p.category); });
    cats.sort();
    var chips = cats.length > 1 ? '<div class="chips" id="chips" role="group" aria-label="Filter by category"><button type="button" class="chip on" data-c="">All (' + posts.length + ')</button>' + cats.map(function (k) {
      var n = posts.filter(function (p) { return p.category === k; }).length;
      return '<button type="button" class="chip" data-c="' + esc(k) + '">' + esc(k) + ' (' + n + ')</button>';
    }).join('') + '</div>' : '';
    var cards = posts.map(function (p) {
      return '<a class="pc" data-cat="' + esc(p.category || '') + '" href="/' + p.slug + '">' + (p.cover ? '<img src="' + esc(p.cover) + '" alt="' + esc(p.coverAlt || '') + '" width="1200" height="630" loading="lazy" style="width:100%;height:auto;border-radius:16px">' : '') +
        (p.category ? '<div class="cat">' + esc(p.category) + '</div>' : '') + '<h2>' + esc(p.title) + '</h2><p>' + esc(p.excerpt || '') + '</p><div class="meta">' + p.minutes + ' min read &nbsp;&middot;&nbsp; ' + humanDate(p.date) + '</div></a>';
    }).join('');
    var filterJs = cats.length > 1 ? '<script>(function(){var box=document.getElementById("chips");if(!box)return;var cards=[].slice.call(document.querySelectorAll(".cards .pc"));function set(k){[].forEach.call(box.querySelectorAll(".chip"),function(b){b.classList.toggle("on",b.getAttribute("data-c")===k)});cards.forEach(function(c){c.hidden=!!k&&c.getAttribute("data-cat")!==k});try{var u=new URL(location.href);if(k)u.searchParams.set("category",k);else u.searchParams.delete("category");history.replaceState(null,"",u)}catch(e){}}box.addEventListener("click",function(e){var b=e.target.closest(".chip");if(b)set(b.getAttribute("data-c"))});try{var q=new URL(location.href).searchParams.get("category");if(q)set(q)}catch(e){}})();</script>' : '';
    var empty = '<p style="font-size:19px">Our first articles are on the way. Meanwhile, if something is on your mind, you are welcome to call us on <a href="tel:+919334128493">+91 93341 28493</a>.</p>';
    return head(c, metaBlock(c, { title: 'Mental health articles and resources | Kimaya', desc: desc, path: '/blog' }), ld) + c.headerIndex +
      '\n<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / Blog</nav>\n<main><div class="hero" style="background:#E6EBE1"><div class="wrap" style="max-width:1100px"><div class="eyebrow">Read, reflect, breathe</div><h1>Mental health articles and resources</h1><p class="lead">Plain-language reading on therapy, parenting, stress and finding calm. Written to be useful, not to alarm.</p></div></div>\n' +
      '<div class="wrap" style="max-width:1100px"><section class="s" style="padding-bottom:72px">' + (posts.length ? chips + '<div class="cards">' + cards + '</div>' + filterJs : empty) +
      '<div class="cta"><h2>Not sure where to start?</h2><p>You don\'t need a crisis to begin. Leave your number and a real person will call you back.</p><a class="btn" href="/#waitlist">Request a call back</a></div></section></div></main>\n' +
      c.footer + '\n' + c.fab + c.barHome + '\n</body>\n</html>\n';
  }

  function buildSitemap(posts, ctx, today) {
    var c = ctx.chrome, x = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
    c.staticPages.forEach(function (p) { x += '  <url><loc>' + c.site + (p.path === '/' ? '/' : p.path) + '</loc><lastmod>' + today + '</lastmod><priority>' + p.pr + '</priority></url>\n'; });
    var sorted = sortPosts(posts);
    x += '  <url><loc>' + c.site + '/blog</loc><lastmod>' + (sorted[0] ? (sorted[0].updated || sorted[0].date) : today) + '</lastmod><priority>0.7</priority></url>\n';
    sorted.forEach(function (p) { x += '  <url><loc>' + c.site + '/' + p.slug + '</loc><lastmod>' + (p.updated || p.date) + '</lastmod><priority>0.6</priority></url>\n'; });
    return x + '</urlset>\n';
  }
  function buildRobots(ctx) {
    return 'User-agent: *\nAllow: /\nDisallow: /blog-src-\n\nSitemap: ' + ctx.chrome.site + '/sitemap.xml\n';
  }

  return { sanitize: sanitize, slugify: slugify, analyze: analyze, buildPost: buildPost, buildIndex: buildIndex, buildSitemap: buildSitemap, buildRobots: buildRobots,
    sortPosts: sortPosts, videoBlock: videoBlock, humanDate: humanDate, stripTags: stripTags, clip: clip, resolveSrc: resolveSrc, wordCount: wordCount, esc: esc };
});
