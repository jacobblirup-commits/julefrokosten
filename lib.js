// Fælles hjælpefunktioner til spiller- og spillederside
(function () {
  "use strict";

  const cfg = window.CONFIG || {};
  const configured =
    cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("DIT-PROJEKT") &&
    cfg.SUPABASE_KEY && !cfg.SUPABASE_KEY.includes("DIN-");

  let db = null;
  if (configured && window.supabase && window.supabase.createClient) {
    db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
      auth: { persistSession: false }
    });
  }

  // Byg DOM-elementer sikkert (al tekst sættes som textContent)
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = String(v);
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
        else if (k === "src" || k === "href") {
          const u = safeUrl(v);
          if (u) node.setAttribute(k, u);
        } else if (v === true) node.setAttribute(k, "");
        else node.setAttribute(k, String(v));
      }
    }
    for (const c of [].concat(children || [])) {
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    }
    return node;
  }

  // Kun https-links eller filer, der ligger på selve siden (fx media/sang.mp3)
  function safeUrl(u) {
    if (typeof u !== "string") return null;
    const s = u.trim();
    if (/^https:\/\//i.test(s)) return s;
    if (/^blob:/i.test(s)) return s;
    if (/^[a-z0-9_\-./æøå ]+$/i.test(s) && !s.startsWith("//") && !s.includes("..")) return s;
    return null;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function fmtTime(iso) {
    const d = new Date(iso);
    return d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });
  }

  function fmtDayTime(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("da-DK", { day: "numeric", month: "short" }) + " " + fmtTime(iso);
  }

  let toastTimer = null;
  function toast(msg, kind) {
    let t = document.getElementById("toast");
    if (!t) { t = el("div", { id: "toast" }); document.body.appendChild(t); }
    t.textContent = msg;
    t.className = "show " + (kind || "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ""; }, 4000);
  }

  // Formindsk billeder fra telefonen før upload
  function resizeImage(file, max) {
    max = max || 1600;
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => resolve(b || file), "image/jpeg", 0.85);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  // Læs optagetidspunkt (EXIF DateTimeOriginal) fra et JPEG, før billedet gøres mindre. Giver null, hvis det ikke findes.
  async function readTakenAt(file) {
    try {
      if (!file || !/jpe?g/i.test(file.type || file.name || "")) return null;
      const buf = await file.slice(0, 256 * 1024).arrayBuffer();
      const v = new DataView(buf);
      if (v.getUint16(0) !== 0xFFD8) return null;
      let off = 2;
      while (off + 4 < v.byteLength) {
        const marker = v.getUint16(off); const len = v.getUint16(off + 2);
        if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) {
          const t = off + 10; const le = v.getUint16(t) === 0x4949;
          const u16 = (o) => v.getUint16(t + o, le), u32 = (o) => v.getUint32(t + o, le);
          const str = (o, n) => { let r = ""; for (let i = 0; i < n; i++) { const c = v.getUint8(t + o + i); if (!c) break; r += String.fromCharCode(c); } return r; };
          const findTag = (ifd, tag) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return e; } return -1; };
          const ifd0 = u32(4);
          let when = null;
          const exifPtr = findTag(ifd0, 0x8769);
          if (exifPtr >= 0) { const sub = u32(exifPtr + 8); const e = findTag(sub, 0x9003); if (e >= 0) when = str(u32(e + 8), 19); }
          if (!when) { const e = findTag(ifd0, 0x0132); if (e >= 0) when = str(u32(e + 8), 19); }
          if (!when) return null;
          const m = when.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
          if (!m) return null;
          const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
          return isNaN(d) ? null : d.toISOString();
        }
        if ((marker & 0xFF00) !== 0xFF00) break;
        off += 2 + len;
      }
    } catch (e) { /* ingen dato */ }
    return null;
  }

  async function uploadFile(bucket, file, prefix) {
    const isImage = file.type && file.type.startsWith("image/");
    const blob = isImage ? await resizeImage(file) : file;
    const ext = isImage ? "jpg" : ((file.name || "").split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = (prefix || "x") + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "." + ext;
    const { error } = await db.storage.from(bucket).upload(path, blob, {
      contentType: isImage ? "image/jpeg" : (file.type || "application/octet-stream"),
      upsert: false
    });
    if (error) throw error;
    return db.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  }

  // Lyt efter ændringer: realtime på "tick" + sikkerhedsnet med polling
  function watch(onChange, pollMs) {
    let pending = null;
    const fire = () => { clearTimeout(pending); pending = setTimeout(onChange, 250); };
    if (db) {
      db.channel("tick")
        .on("postgres_changes", { event: "*", schema: "public", table: "tick" }, fire)
        .subscribe();
    }
    setInterval(onChange, pollMs || 20000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) fire(); });
  }

  // Videoer genbruges mellem omtegninger, så de ikke blinker sort, hver gang siden opdateres
  const vidCache = new Map();
  function cachedVideo(key, make) {
    const c = vidCache.get(key);
    if (c && !c._hhUsed) { c._hhUsed = true; queueMicrotask(() => { c._hhUsed = false; }); return c; }
    const n = make();
    if (!c) { vidCache.set(key, n); n._hhUsed = true; queueMicrotask(() => { n._hhUsed = false; }); }
    return n;
  }

  function media(url, type) {
    const u = safeUrl(url);
    if (!u) return null;
    if (type === "audio") return el("audio", { controls: true, preload: "none", src: u, class: "media" });
    if (type === "video") return cachedVideo("m|" + u, () => el("video", { controls: true, playsinline: true, preload: "metadata", src: u, class: "media" }));
    // Hentes med det samme (ikke "lazy"), så billedet ikke står tomt, når siden tegnes forfra på iPhone
    return el("img", { src: u, alt: "", class: "media", decoding: "async" });
  }

  // Billede eller video ud fra filnavnet (spillernes bidrag gemmes kun som URL)
  const isVideoUrl = (u) => /\.(mp4|mov|m4v|webm|3gp|qt)(\?|$)/i.test(u || "");
  function answerMedia(url, cls, thumb) {
    const u = safeUrl(url);
    if (!u) return null;
    if (isVideoUrl(u) && thumb) {
      // Lille miniature med ▶ – tryk åbner videoen i fuld skærm
      return cachedVideo("t|" + (cls || "") + "|" + u, () => el("div", { class: "vthumb " + (cls || ""), "data-video": u },
        [el("video", { muted: true, playsinline: true, preload: "metadata", src: u + "#t=0.1" }), el("span", { class: "vplay", text: "▶" })]));
    }
    if (isVideoUrl(u)) return cachedVideo("v|" + (cls || "") + "|" + u, () => el("video", { controls: true, playsinline: true, preload: "metadata", src: u, class: cls || "media" }));
    return el("img", { src: u, alt: "", class: cls || "media", decoding: "async" });
  }

  // Mens en video afspilles eller et billede/video er åbent i fuld skærm, må siden ikke tegnes om
  function mediaBusy() {
    if (document.querySelector(".lightbox")) return true;
    return [...document.querySelectorAll("video")].some((v) => !v.paused && !v.ended);
  }
  const mediaIdle = () => document.dispatchEvent(new Event("hh-media-idle"));
  document.addEventListener("ended", mediaIdle, true);
  document.addEventListener("pause", (e) => {
    // Lidt pause før opdatering, så man kan fortsætte, hvor man slap
    const v = e.target;
    setTimeout(() => { if (v.paused && !mediaBusy()) mediaIdle(); }, 20000);
  }, true);

  // Tryk på et billede for at se det i fuld størrelse (beskeder, opgaver og billedgitter)
  function openLightbox(src, isVideo) {
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey); mediaIdle(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const img = isVideo ? el("video", { controls: true, autoplay: true, playsinline: true, class: "lb-img" }) : el("img", { alt: "", class: "lb-img" });
    img.setAttribute("src", src); // kilden kommer fra et billede/video, der allerede vises
    const box = el("div", { class: "lightbox", onclick: (e) => { if (e.target !== img) close(); } }, [
      img,
      el("button", { class: "lb-close", text: "✕", "aria-label": "Luk", onclick: close })
    ]);
    document.body.appendChild(box);
    document.addEventListener("keydown", onKey);
  }
  document.addEventListener("click", (e) => {
    const t = e.target;
    const vt = t && t.closest && t.closest(".vthumb");
    if (vt && !t.closest(".lightbox")) { e.preventDefault(); openLightbox(vt.getAttribute("data-video"), true); return; }
    if (!t || t.tagName !== "IMG" || t.closest(".lightbox")) return;
    const inGrid = t.closest(".grid a, .ans a");
    if (!t.classList.contains("media") && !inGrid) return;
    e.preventDefault();
    openLightbox(t.currentSrc || t.src);
  }, true);

  // Gør links i tekst klikbare (kun http/https), resten forbliver ren tekst
  const URL_RE = /(https?:\/\/[^\s<>"']+)/gi;
  // @tags fremhæves (fx "@Kim", "@Masteren")
  const TAG_RE = /(^|[^\p{L}\p{N}])(@[\p{L}]{2,20})/gu;
  function addText(frag, str) {
    let last = 0, m;
    TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(str))) {
      const start = m.index + m[1].length;
      if (start > last) frag.appendChild(document.createTextNode(str.slice(last, start)));
      const span = document.createElement("span");
      span.className = "mention"; span.textContent = m[2];
      frag.appendChild(span);
      last = start + m[2].length;
    }
    if (last < str.length) frag.appendChild(document.createTextNode(str.slice(last)));
  }

  // Når man skriver "@" + bogstaver, vises forslag til navne lige under feltet
  function mentionSuggest(ta, names, onChange) {
    const box = el("div", { class: "mention-suggest", style: "display:none" });
    const update = () => {
      const pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
      const m = ta.value.slice(0, pos).match(/(^|[^\p{L}\p{N}])@([\p{L}]*)$/u);
      clear(box);
      if (!m) { box.style.display = "none"; return; }
      const q = m[2].toLowerCase();
      const hits = names.filter((n) => n.toLowerCase().startsWith(q) && n.toLowerCase() !== q);
      if (!hits.length) { box.style.display = "none"; return; }
      hits.forEach((n) => box.appendChild(el("button", { type: "button", class: "chip", text: "@" + n,
        onpointerdown: (e) => e.preventDefault(),
        onclick: () => {
          const start = pos - m[2].length;
          const after = ta.value.slice(pos);
          ta.value = ta.value.slice(0, start) + n + (after.startsWith(" ") ? "" : " ") + after;
          const c = start + n.length + 1;
          ta.focus(); try { ta.setSelectionRange(c, c); } catch (e) {}
          box.style.display = "none";
          if (onChange) onChange();
        } })));
      box.style.display = "flex";
    };
    ta.addEventListener("input", update);
    ta.addEventListener("click", update);
    ta.addEventListener("blur", () => setTimeout(() => { box.style.display = "none"; }, 200));
    return box;
  }

  // Pointspecifikation for én spiller (bruges under Stilling i både app og master)
  // Google Maps-link til en adresse (åbner appen på telefonen, ellers i browseren)
  function mapsUrl(addr) {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(addr);
  }

  function pointSpec(list, isPending) {
    const rows = [...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)); // nyeste øverst
    const total = rows.reduce((s, p) => s + p.amount, 0);
    const day = (iso) => { const d = new Date(iso); return d.getDate() + "/" + (d.getMonth() + 1); };
    return el("div", { class: "spec" }, [
      rows.length ? null : el("div", { class: "spec-empty", text: "Ingen point endnu." }),
      ...rows.map((p) => {
        const parts = (p.reason || "").split(" · ");
        const what = parts.shift() || "Point";
        const detail = parts.join(" · ");
        return el("div", { class: "spec-row" + (isPending && isPending(p) ? " pending" : "") }, [
          el("span", { class: "spec-day", text: day(p.created_at) }),
          el("span", { class: "spec-why" }, [
            el("span", { text: what }),
            detail ? el("small", { text: detail }) : null,
            isPending && isPending(p) ? el("small", { class: "spec-pend", text: "Ikke vist for spillerne endnu" }) : null
          ]),
          el("b", { class: "spec-amt " + (p.amount < 0 ? "neg" : "pos"), text: (p.amount > 0 ? "+" : p.amount < 0 ? "−" : "") + Math.abs(p.amount) })
        ]);
      }),
      rows.length ? el("div", { class: "spec-total" }, [el("span", { text: "I alt" }), el("b", { text: String(total) })]) : null
    ]);
  }

  function linkify(text) {
    const frag = document.createDocumentFragment();
    const s = String(text || "");
    let last = 0, m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(s))) {
      let url = m[1].replace(/[.,!?)\]]+$/, "");
      const end = m.index + url.length;
      if (m.index > last) addText(frag, s.slice(last, m.index));
      const href = url.replace(/^http:\/\//i, "https://");
      const a = document.createElement("a");
      a.href = href; a.target = "_blank"; a.rel = "noopener"; a.textContent = url;
      frag.appendChild(a);
      last = end;
      URL_RE.lastIndex = end;
    }
    if (last < s.length) addText(frag, s.slice(last));
    return frag;
  }

  // Finder første YouTube-link i en tekst og laver en afspiller
  function youtubeId(text) {
    const m = String(text || "").match(/(?:youtube\.com\/(?:watch\?(?:[^\s]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    return m ? m[1] : null;
  }
  function youtubeEmbed(text) {
    const id = youtubeId(text);
    if (!id) return null;
    const wrap = document.createElement("div");
    wrap.className = "yt";
    const f = document.createElement("iframe");
    f.src = "https://www.youtube-nocookie.com/embed/" + id + "?playsinline=1&rel=0";
    f.title = "YouTube-video";
    f.loading = "lazy";
    f.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    f.allowFullscreen = true;
    f.referrerPolicy = "strict-origin-when-cross-origin";
    wrap.appendChild(f);
    return wrap;
  }

  // Tekstafsnit med klikbare links
  function richText(cls, text) {
    const p = document.createElement("p");
    p.className = cls;
    p.appendChild(linkify(text));
    return p;
  }

  const KIND_LABEL = { quiz: "Quiz", text: "Svar", photo: "Foto", info: "Info", poll: "Afstemning" };

  // iPhone: når tastaturet lukkes, kan den faste bundmenu blive hængende midt på skærmen.
  // Skjul menuen mens der skrives, og tving en ny placering, når tastaturet er væk.
  (function keepTabsAtBottom() {
    const isField = (t) => t && t.matches && t.matches("textarea, input:not([type=checkbox]):not([type=radio]):not([type=file]), select, [contenteditable]");
    // Kun felter, der åbner tastaturet, skjuler menuen (ikke dato-/tidsvælgere og lister)
    const isKeyboardField = (t) => t && t.matches && t.matches("textarea, input[type=text], input[type=number], input[type=password], input[type=search], input[type=email], input[type=tel], input:not([type]), [contenteditable]");
    const vv = window.visualViewport;
    const keyboardOpen = () => !!vv && vv.height < window.innerHeight * 0.8;
    // Som app på hjemmeskærmen kan iPhone "glemme", at tastaturet er lukket: så tror den, skærmen
    // er et tastatur kortere, og menuen hænger midt på skærmen. Det måles mod den rigtige skærmhøjde.
    const standalone = () => window.navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
    const stuckDelta = () => {
      if (!standalone() || !window.matchMedia || !matchMedia("(orientation: portrait)").matches) return 0;
      if (isKeyboardField(document.activeElement)) return 0;
      const d = screen.height - window.innerHeight;
      return d > 120 ? d : 0;
    };
    const fixStuck = () => {
      const bar = document.getElementById("tabs");
      if (!bar) return;
      if (!stuckDelta()) { bar.style.transform = ""; return; }
      window.scrollTo(window.scrollX, window.scrollY + 1);
      window.scrollTo(window.scrollX, window.scrollY - 1);
      setTimeout(() => { const d = stuckDelta(); bar.style.transform = d ? "translateY(" + d + "px)" : ""; }, 120);
    };
    const reflow = () => {
      const bar = document.getElementById("tabs");
      if (!bar) return;
      bar.style.display = "none";
      void bar.offsetHeight;
      bar.style.display = "";
      window.scrollTo(window.scrollX, window.scrollY);
      fixStuck();
    };
    const showBar = () => { if (document.body.classList.contains("typing")) { document.body.classList.remove("typing"); reflow(); } };
    document.addEventListener("focusin", (e) => { if (isKeyboardField(e.target)) document.body.classList.add("typing"); });
    document.addEventListener("focusout", (e) => {
      if (!isField(e.target)) return;
      setTimeout(() => {
        if (isKeyboardField(document.activeElement)) return;
        showBar();
        setTimeout(reflow, 350);
      }, 60);
    });
    // Tryk på en knap eller et link: tastaturet er væk, så menuen skal frem igen
    document.addEventListener("click", (e) => { if (!isKeyboardField(e.target)) setTimeout(() => { if (!keyboardOpen()) showBar(); }, 150); }, true);
    if (vv) {
      let t = null;
      vv.addEventListener("resize", () => {
        clearTimeout(t);
        t = setTimeout(() => { if (!keyboardOpen()) { showBar(); reflow(); } }, 150);
      });
    }
    // Sikkerhedsnet: menuen må aldrig blive væk, når tastaturet ikke er åbent
    setInterval(() => { if (document.body.classList.contains("typing") && !keyboardOpen() && !isKeyboardField(document.activeElement)) showBar(); }, 2000);
    setInterval(fixStuck, 1500);
    window.addEventListener("orientationchange", () => setTimeout(fixStuck, 400));
    let st = null;
    window.addEventListener("scroll", () => {
      clearTimeout(st);
      st = setTimeout(() => {
        const bar = document.getElementById("tabs");
        if (!bar || bar.hidden || isField(document.activeElement)) return;
        fixStuck();
        const h = vv ? vv.height : window.innerHeight;
        if (Math.abs(bar.getBoundingClientRect().bottom - h) > 4) reflow();
      }, 120);
    }, { passive: true });
  })();

  // Ny version lagt op? Når databasen siger en anden version end den, telefonen kører, genindlæses appen (højst én gang pr. version)
  const APP_VERSION = "2026-12-12b";
  function checkVersion(v) {
    if (!v || v === APP_VERSION) return;
    const k = "hh_reload_" + v;
    try { if (sessionStorage.getItem(k)) return; } catch (e) { return; }
    const a = document.activeElement;
    if (a && (a.tagName === "TEXTAREA" || a.tagName === "INPUT")) return;
    try { sessionStorage.setItem(k, "1"); } catch (e) { return; }
    location.reload();
  }

  window.HH = { mapsUrl, pointSpec, mentionSuggest, mediaBusy, isVideoUrl, answerMedia, readTakenAt, checkVersion, APP_VERSION, db, configured, el, clear, safeUrl, fmtTime, fmtDayTime, toast, uploadFile, watch, media, KIND_LABEL, linkify, youtubeEmbed, richText };
})();
