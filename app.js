// Spillersiden
(function () {
  "use strict";
  const { db, configured, el, clear, fmtTime, fmtDayTime, toast, uploadFile, readTakenAt, watch, media, KIND_LABEL, youtubeEmbed, richText, answerMedia, isVideoUrl, mediaBusy } = window.HH;
  const PREVIEW_ID = Number(new URLSearchParams(location.search).get("preview")) || null;
  // Testspiller for masteren: ?test=1 – ser alt som en spiller, men intet gemmes, og spillerne kan ikke se den
  const TEST = new URLSearchParams(location.search).get("test") === "1" && !PREVIEW_ID;
  const TEST_ID = -1;

  const main = document.getElementById("main");
  const tabsNav = document.getElementById("tabs");
  const badge = document.getElementById("badge");

  const S = {
    settings: {}, players: [], messages: [], stops: [], rounds: [],
    questions: [], answers: [], points: [], mine: new Map(), loaded: false, offset: 0
  };
  const serverNow = () => Date.now() + (S.offset || 0);
  const endsAt = (q) => Date.parse(q.started_at) + q.time_limit * 1000;
  const timeUp = (q) => !!(q.time_limit && q.started_at && serverNow() >= endsAt(q));
  // Spilleren gemmes både i telefonen og i adressen (?p=), så en genvej på hjemmeskærmen husker navnet
  const urlPlayer = Number(new URLSearchParams(location.search).get("p")) || null;
  let me = TEST ? TEST_ID : (Number(localStorage.getItem("hh_player")) || urlPlayer || null);
  function rememberMe() {
    if (TEST) return;
    if (me) {
      localStorage.setItem("hh_player", String(me));
      const u = new URL(location.href);
      if (u.searchParams.get("p") !== String(me)) { u.searchParams.set("p", String(me)); history.replaceState(null, "", u); }
    } else {
      localStorage.removeItem("hh_player");
      // Ny spiller på telefonen: start forfra med læste beskeder
      localStorage.removeItem("hh_read_msg");
      localStorage.removeItem("hh_seen_msg");
      sessionStorage.removeItem("hh_install_hide");
      localStorage.removeItem("hh_install_step");
      const u = new URL(location.href);
      if (u.searchParams.has("p")) { u.searchParams.delete("p"); history.replaceState(null, "", u); }
    }
  }
  rememberMe();
  let tab = "now";
  let busy = false;          // fx mens et billede uploades
  let deferred = false;
  // Halvskrevne svar/kommentarer gemmes, så de ikke forsvinder, når siden opdateres
  const drafts = new Map();
  const keepDraft = (node, key, fallback) => {
    node.value = drafts.has(key) ? drafts.get(key) : fallback;
    node.addEventListener("input", () => drafts.set(key, node.value));
    return node;
  };      // gem en opdatering til brugeren er færdig med at skrive
  document.addEventListener("hh-media-idle", () => { if (deferred) render(); });
  let knownQ = null;         // spørgsmål vi allerede har vist
  let lastMsgId = null;

  // ---------- Føj til hjemmeskærm ----------
  let installEvent = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; render(); });
  window.addEventListener("appinstalled", () => { installEvent = null; localStorage.setItem("hh_installed", "1"); render(); });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  const ua = navigator.userAgent || "";
  const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const inAppBrowser = /FBAN|FBAV|FB_IAB|Instagram|Messenger|Line\/|Snapchat/i.test(ua);

  // ---------- Push-notifikationer ----------
  const VAPID_PUBLIC = "BNe2ndrW5MVfI_fyjPj5awXim7kTgF8_567xOamivtQKA8CG4Rnj1TlLtTPVXT1t0Qn8SFWSl7_ftHjsrBXc0zk";
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const pushPossibleHere = () => pushSupported() && (isStandalone() || !isIOS);
  function b64ToBytes(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function subscribePush(quiet) {
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
      const j = sub.toJSON();
      const { error } = await db.rpc("save_push", { p_player: me, p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
      if (error) throw error;
      localStorage.setItem("hh_push", "1");
      if (!quiet) toast("🔔 Notifikationer er slået til");
    } catch (e) {
      console.error(e);
      if (!quiet) toast("Kunne ikke slå notifikationer til", "bad");
    }
    render();
  }
  // Fejlsøgning: gemmer kort, hvordan telefonen står (hjemmeskærm/Safari, tilladelse, tilmelding)
  async function logDiag() {
    try {
      let endpoint = null, hasSub = false;
      if (pushSupported() && navigator.serviceWorker) {
        const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 4000))]);
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) { hasSub = true; endpoint = sub.endpoint; }
      }
      await db.rpc("log_diag", { p_player: me, p_standalone: !!isStandalone(), p_permission: "Notification" in window ? Notification.permission : "ingen",
        p_has_sub: hasSub, p_endpoint: endpoint, p_ua: navigator.userAgent, p_visible: document.visibilityState });
    } catch (e) { /* ingen fejlbeskeder til spilleren */ }
  }
  function pushCard() {
    // Testspilleren ser altid boksen (til skærmbilleder), men knappen gør ingenting
    if (TEST) return el("div", { class: "card install" }, [
      el("b", { text: "🔔 Få besked, når der sker noget" }),
      el("p", { class: "small", text: "Slå notifikationer til, så får du besked om nye opgaver og beskeder fra masteren." }),
      el("button", { class: "btn", text: "Slå notifikationer til", onclick: () => toast("Testspiller – her sker ingenting") })
    ]);
    if (!me || !pushPossibleHere()) return null;
    if (Notification.permission === "granted" && localStorage.getItem("hh_push")) return null;
    if (Notification.permission === "denied") {
      return el("div", { class: "card install" }, [
        el("b", { text: "🔕 Notifikationer er slået fra" }),
        el("p", { class: "small", text: isIOS ? "Slå dem til i Indstillinger → Notifikationer → Julefrokost." : "Slå dem til i telefonens indstillinger for appen." })
      ]);
    }
    return el("div", { class: "card install" }, [
      el("b", { text: "🔔 Få besked, når der sker noget" }),
      el("p", { class: "small", text: "Slå notifikationer til, så får du besked om nye opgaver og beskeder fra masteren." }),
      el("button", { class: "btn", text: "Slå notifikationer til", onclick: async () => {
        const p = await Notification.requestPermission();
        if (p === "granted") subscribePush(false);
        else render();
      } })
    ]);
  }
  // Har man allerede sagt ja, så sørg stille og roligt for at abonnementet er gemt
  navigator.serviceWorker && navigator.serviceWorker.addEventListener && navigator.serviceWorker.addEventListener("message", (e) => { if (e.data === "refresh") load(); });

  function installCard() {
    if (isStandalone() || sessionStorage.getItem("hh_install_hide")) return null;
    const card = el("div", { class: "card install" });
    const hide = el("button", { class: "link dark", text: "Skjul", onclick: () => { sessionStorage.setItem("hh_install_hide", "1"); render(); } });
    card.appendChild(el("div", { class: "row" }, [el("b", { class: "grow", text: "📲 Læg appen på din hjemmeskærm" }), hide]));
    card.appendChild(el("p", { class: "small", text: "Så åbner den som en rigtig app, og du er altid logget ind." }));
    if (installEvent) {
      card.appendChild(el("button", { class: "btn", text: "Tilføj til hjemmeskærm", onclick: async () => {
        installEvent.prompt();
        try { await installEvent.userChoice; } catch (e) { /* */ }
        installEvent = null; render();
      } }));
    } else {
      card.appendChild(el("button", { class: "btn", text: "Vis mig hvordan", onclick: () => showInstallHelp() }));
    }
    return card;
  }

  function installSteps() {
    return inAppBrowser
      ? ["Du har åbnet linket inde i Messenger/Facebook. Tryk på ••• eller ⋯ øverst/nederst, og vælg \"Åbn i Safari\" (eller \"Åbn i browser\").",
         "Følg derefter vejledningen igen derfra."]
      : isIOS
        ? ["Tryk på Del-knappen ⬆️ nederst i Safari (firkanten med en pil op).",
           "Scroll ned, og tryk \"Føj til hjemmeskærm\".",
           "Tryk \"Tilføj\" øverst til højre. Nu ligger appen på din hjemmeskærm 🍺"]
        : ["Tryk på menuen ⋮ øverst til højre i Chrome.",
           "Vælg \"Føj til startskærm\" eller \"Installer app\".",
           "Bekræft. Nu ligger appen på din hjemmeskærm 🍺"];
  }

  function showInstallHelp() {
    const steps = installSteps();
    const overlay = el("div", { class: "overlay", onclick: (e) => { if (e.target === overlay) overlay.remove(); } }, [
      el("div", { class: "sheet" }, [
        el("h3", { text: "📲 Sådan gør du" }),
        el("ol", {}, steps.map((s) => el("li", { text: s }))),
        el("button", { class: "btn", text: "Forstået", onclick: () => overlay.remove() })
      ])
    ]);
    document.body.appendChild(overlay);
  }

  const playerName = (id) => id === TEST_ID ? "Testspiller (Masteren)" : (S.players.find((p) => p.id === id) || {}).name || "?";

  // ---------- Testspiller: alle skrivninger bliver i browseren ----------
  const T = { starts: new Map(), answers: new Map(), votes: new Map(), prompts: new Map(), pin: "" };
  const upload = TEST
    ? async (bucket, file) => URL.createObjectURL(file)
    : uploadFile;
  if (TEST && db) {
    const realRpc = db.rpc.bind(db);
    const nowIso = () => new Date(serverNow()).toISOString();
    const ok = (data) => ({ data: data === undefined ? null : data, error: null });
    const fail = (m) => ({ data: null, error: { message: m } });
    db.rpc = async (fn, args) => {
      args = args || {};
      if (fn === "public_questions") {
        const r = await realRpc(fn, { p_player: null });
        if (r.error) return r;
        for (const q of r.data) {
          const st = T.starts.get(q.id);
          if (!st) continue;
          q.started_at = st;
          if (q.prompt === null && q.time_limit) {
            if (!T.prompts.has(q.id)) {
              const pr = await realRpc("admin_preview_question", { p_pin: T.pin, p_id: q.id });
              if (!pr.error && pr.data) T.prompts.set(q.id, pr.data);
            }
            const full = T.prompts.get(q.id);
            if (full) { q.prompt = full.prompt; q.options = full.options; q.media_url = full.media_url; q.media_type = full.media_type; }
          }
        }
        return r;
      }
      if (fn === "vote_data") {
        const r = await realRpc(fn, { p_player: null });
        if (!r.error) for (const v of r.data) v.my_target = T.votes.has(v.question_id) ? T.votes.get(v.question_id) : null;
        return r;
      }
      if (fn === "my_answers") return ok([...T.answers.values()]);
      if (fn === "start_question") {
        const q = S.questions.find((x) => x.id === args.p_question);
        if (!q || isClosed(q)) return fail("Opgaven er ikke åben");
        if (!T.starts.has(q.id)) T.starts.set(q.id, nowIso());
        return ok(T.starts.get(q.id));
      }
      if (fn === "submit_answer") {
        const q = S.questions.find((x) => x.id === args.p_question);
        if (!q || isClosed(q)) return fail("Opgaven er ikke åben");
        if (q.kind === "quiz" && T.answers.has(q.id)) return fail("Svaret er låst");
        if (q.time_limit) {
          const st = T.starts.get(q.id);
          if (!st) return fail("Timeren er ikke startet");
          if (serverNow() > Date.parse(st) + (q.time_limit + 3) * 1000) return fail("Tiden er gået");
        }
        const prev = T.answers.get(q.id) || {};
        T.answers.set(q.id, { question_id: q.id, answer: args.p_answer, photo_url: args.p_photo || prev.photo_url || null, created_at: nowIso() });
        return ok();
      }
      if (fn === "cast_vote") { T.votes.set(args.p_question, args.p_target); return ok(); }
      if (["join_player", "save_push", "set_photo_taken", "player_message", "player_delete_message", "share_photo", "delete_my_photo"].includes(fn)) {
        if (fn === "player_message" || fn === "share_photo") toast("🧪 Testspiller: intet blev gemt eller sendt");
        return ok();
      }
      return realRpc(fn, args);
    };
  }

  // ---------- Hent data ----------
  async function load() {
    if (!db) return;
    try {
      const [st, pl, ms, sp, rd, qs, an, pt, ph, vd] = await Promise.all([
        db.from("settings").select("key,value"),
        db.from("players").select("id,name,joined_at,leader_text,last_text,retired_at").order("name"),
        db.from("messages").select("id,body,media_url,media_type,created_at,player_id").order("created_at", { ascending: false }).limit(100),
        db.from("stops").select("id,sort,time_label,title,teaser,address").order("sort").order("id"),
        db.from("rounds").select("id,sort,title,intro").order("sort").order("id"),
        db.rpc("public_questions", { p_player: me || null }),
        db.from("answers").select("id,question_id,player_id,answer,photo_url,created_at").order("created_at", { ascending: false }),
        db.from("points").select("id,player_id,amount,reason,question_id,created_at").order("created_at", { ascending: false }),
        db.from("photos").select("id,player_id,url,caption,created_at").order("created_at", { ascending: false }),
        db.rpc("vote_data", { p_player: me || null })
      ]);
      const err = [st, pl, ms, sp, rd, qs, an, pt, ph, vd].find((r) => r.error);
      if (err) throw err.error;

      S.settings = Object.fromEntries(st.data.map((r) => [r.key, r.value]));
      window.HH.checkVersion(S.settings.app_version);
      S.players = pl.data; S.messages = ms.data; S.stops = sp.data; S.rounds = rd.data;
      S.questions = qs.data || []; S.answers = an.data; S.points = pt.data; S.photos = ph.data || [];
      S.votes = new Map();
      for (const r of vd.data || []) {
        const v = S.votes.get(r.question_id) || { mine: r.my_target, voters: r.voters, results: [] };
        if (r.target_id !== null && r.target_id !== undefined) v.results.push({ target: r.target_id, votes: r.votes });
        S.votes.set(r.question_id, v);
      }
      if (S.questions[0] && S.questions[0].server_now) S.offset = Date.parse(S.questions[0].server_now) - Date.now();

      // Spillederen kan nulstille en spiller; så glemmer telefonen navnet
      const mePlayer = me && S.players.find((p) => p.id === me);
      if (!TEST && me && (!mePlayer || !mePlayer.joined_at)) { me = null; rememberMe(); }
      if (me) {
        const mine = await db.rpc("my_answers", { p_player: me });
        if (!mine.error) S.mine = new Map(mine.data.map((r) => [r.question_id, r]));
      }
      notify();
      if (!TEST && !S.loaded && me && pushPossibleHere() && Notification.permission === "granted") subscribePush(true);
      if (!TEST && !S.loaded && me) { logDiag(); document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && me) logDiag(); }); }
      S.loaded = true;
      render();
    } catch (e) {
      console.error(e);
      if (!S.loaded) showError("Kunne ikke hente spillet. Tjek din forbindelse og prøv igen.");
    }
  }

  function notify() {
    const newest = S.messages[0];
    if (S.loaded && newest && lastMsgId !== null && newest.id > lastMsgId) {
      if (!newest.player_id) {
        toast("📣 " + (newest.body ? newest.body.slice(0, 120) : "Ny besked fra masteren"));
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      } else if (newest.player_id !== me) {
        toast("💬 " + playerName(newest.player_id).split(" ")[0] + ": " + (newest.body ? newest.body.slice(0, 80) : "📷"));
      }
    }
    if (newest) lastMsgId = Math.max(lastMsgId || 0, newest.id);

    const ids = new Set(S.questions.map((q) => q.id));
    if (knownQ && S.loaded) {
      const fresh = [...ids].filter((id) => !knownQ.has(id));
      if (fresh.length) {
        toast(fresh.length === 1 ? "🎯 Ny opgave!" : "🎯 " + fresh.length + " nye opgaver!");
        if (navigator.vibrate) navigator.vibrate(300);
      }
    }
    knownQ = ids;
  }

  function showError(msg) {
    clear(main);
    main.appendChild(el("div", { class: "card error" }, [el("p", { text: msg }), el("button", { class: "btn", text: "Prøv igen", onclick: load })]));
  }

  // ---------- Render ----------
  function render(force) {
    if (PREVIEW_ID) { if (previewQ) renderPreview(); return; }
    document.title = S.settings.title || "Julefrokost 2026";
    document.getElementById("title").textContent = S.settings.title || "Julefrokost 2026";
    renderWho();
    renderBadge();
    tickClock();

    const a = document.activeElement;
    if (!force && (busy || mediaBusy() || (a && main.contains(a) && (a.tagName === "TEXTAREA" || a.tagName === "INPUT")))) {
      deferred = true;
      return;
    }
    deferred = false;
    tabsNav.hidden = !me;
    clear(main);
    if (!me && !isStandalone() && !localStorage.getItem("hh_install_step")) return renderInstallStep();
    if (!me) return renderPick();
    if (TEST) main.appendChild(el("div", { class: "test-banner" }, [
      el("b", { text: "🧪 Testspiller" }),
      el("span", { text: " – du ser appen som en spiller. Intet gemmes, og spillerne kan ikke se dig. Genindlæs siden for at starte forfra." })]));
    if (tab === "now") renderNow();
    else if (tab === "msgs") renderMsgs();
    else if (tab === "program") renderProgram();
    else if (tab === "photos") renderPhotos();
    else if (tab === "score") renderScore();
  }

  function renderWho() {
    const who = document.getElementById("who");
    clear(who);
    if (me) who.textContent = "Du er " + playerName(me);
  }

  function renderBadge() {
    const seen = Number(localStorage.getItem("hh_seen_msg")) || 0;
    const n = S.messages.filter((m) => m.id > seen && m.player_id !== me).length;
    badge.hidden = n === 0 || tab === "msgs";
    badge.textContent = n > 9 ? "9+" : String(n);
  }

  function renderInstallStep() {
    const steps = installSteps();
    main.appendChild(el("section", { class: "hero" }, [
      el("div", { class: "big-emoji", text: "📲" }),
      el("h2", { text: "Først: Læg appen på din hjemmeskærm" }),
      el("p", { class: "muted light", text: "Så har du den lige ved hånden hele vejen op til julefrokosten – og på dagen." })
    ]));
    const card = el("div", { class: "card install-step" });
    if (installEvent) {
      card.appendChild(el("button", { class: "btn wide", text: "Tilføj til hjemmeskærm", onclick: async () => {
        installEvent.prompt();
        try { await installEvent.userChoice; } catch (e) { /* */ }
        installEvent = null; render();
      } }));
    } else {
      card.appendChild(el("ol", { class: "steps" }, steps.map((s) => el("li", { text: s }))));
      if (isIOS && !inAppBrowser) card.appendChild(el("p", { class: "small muted", text: "Åbn derefter appen fra hjemmeskærmen og vælg dit navn dér." }));
    }
    main.appendChild(card);
    main.appendChild(el("button", { class: "btn ghost light wide", text: "Spring over – fortsæt i browseren", onclick: () => {
      localStorage.setItem("hh_install_step", "1"); render();
    } }));
  }

  function renderPick() {
    main.appendChild(el("section", { class: "hero" }, [
      el("div", { class: "big-emoji", text: "🎄" }),
      el("h2", { text: "Hvem er du?" }),
      el("p", { class: "muted", text: "Vælg dit navn. Du kan ikke skifte bagefter, så vælg rigtigt 😉" })
    ]));
    const list = el("div", { class: "pick" });
    for (const p of S.players) {
      list.appendChild(el("button", {
        class: "btn pick-btn" + (p.joined_at ? " taken" : ""),
        onclick: async () => {
          if (p.joined_at) return toast(p.name.split(" ")[0] + " er allerede valgt. Er det dig, så bed masteren (Jacob) om at nulstille dig.");
          if (!confirm("Er du " + p.name + "? Du kan ikke skifte bagefter.")) return;
          me = p.id;
          rememberMe();
          await db.rpc("join_player", { p_player: p.id });
          toast("Velkommen, " + p.name.split(" ")[0] + "! 🍻");
          load();
        }
      }, [p.joined_at ? el("span", { class: "taken-name" }, [p.name, el("small", { text: "🔒 Er allerede logget ind på en anden telefon" })]) : p.name]));
    }
    main.appendChild(list);
  }

  function countdownParts() {
    const start = Date.parse(S.settings.start_at || "");
    if (isNaN(start)) return null;
    const diff = start - Date.now();
    if (diff <= 0) return { done: true };
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    return { d, h, m, s };
  }

  function tickClock() {
    const c = countdownParts();
    const clock = document.getElementById("clock");
    if (!c || c.done) clock.textContent = new Date().toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });
    else clock.textContent = (c.d ? c.d + "d " : "") + String(c.h).padStart(2, "0") + ":" + String(c.m).padStart(2, "0") + ":" + String(c.s).padStart(2, "0");
    const big = document.getElementById("bigcount");
    if (big && c && !c.done) {
      clear(big);
      for (const [v, l] of [[c.d, "dage"], [c.h, "timer"], [c.m, "min"], [c.s, "sek"]]) {
        big.appendChild(el("div", { class: "cd" }, [el("b", { text: String(v) }), el("span", { text: l })]));
      }
    }
  }

  function latestMessageCard() {
    const m = S.messages.find((x) => !x.player_id);
    if (!m) return null;
    if (m.id <= (Number(localStorage.getItem("hh_read_msg")) || 0)) return null;
    return el("div", { class: "card msg-latest" }, [
      el("div", { class: "msg-head" }, [el("span", { text: "📣 Fra masteren" }), el("time", { text: fmtTime(m.created_at) })]),
      m.body ? richText("msg-body", m.body) : null,
      youtubeEmbed(m.body),
      media(m.media_url, m.media_type),
      el("div", { class: "row msg-actions" }, [
        el("button", { class: "btn small secondary", text: "✓ Læst", onclick: () => {
          localStorage.setItem("hh_read_msg", String(m.id));
          localStorage.setItem("hh_seen_msg", String(Math.max(m.id, Number(localStorage.getItem("hh_seen_msg")) || 0)));
          render();
        } }),
        S.messages.length > 1 ? el("button", { class: "btn small ghost", text: "Alle beskeder", onclick: () => switchTab("msgs") }) : null
      ])
    ]);
  }
  const masterRead = () => {
    const m = S.messages.find((x) => !x.player_id);
    return m ? m.id : 0;
  };

  function renderNow() {
    const cdNow = countdownParts();
    if (S.rounds.length && cdNow && !cdNow.done) {
      main.appendChild(el("section", { class: "hero compact" }, [
        el("div", { id: "bigcount", class: "bigcount" }),
        el("p", { class: "meet", text: S.settings.meet_text || "" })
      ]));
      tickClock();
    }
    const icTop = installCard();
    if (icTop) main.appendChild(icTop);
    const pc = pushCard();
    if (pc) main.appendChild(pc);
    const card = latestMessageCard();
    if (card) main.appendChild(card);

    if (S.rounds.length === 0) {
      const c = countdownParts();
      main.appendChild(el("section", { class: "hero" }, [
        el("div", { class: "big-emoji", text: "🍺" }),
        el("h2", { text: c && c.done ? "Snart sker der noget…" : "Nedtælling" }),
        c && !c.done ? el("div", { id: "bigcount", class: "bigcount" }) : null,
        el("p", { class: "meet", text: S.settings.meet_text || "" }),
        S.settings.bring_text ? el("p", { class: "muted prewrap", text: S.settings.bring_text }) : null,
        el("p", { class: "muted small", text: "Mere afsløres ikke. Hold øje med telefonen." })
      ]));
      tickClock();
      return;
    }

    const rounds = [...S.rounds].sort((a, b) => b.sort - a.sort || b.id - a.id);
    for (const r of rounds) {
      const qs = S.questions.filter((q) => q.round_id === r.id);
      const sec = el("section", { class: "round" }, [
        el("h2", { text: r.title }),
        r.intro ? el("p", { class: "muted", text: r.intro }) : null
      ]);
      if (!qs.length) sec.appendChild(el("p", { class: "muted small", text: "Opgaverne kommer om lidt…" }));
      // Åbne opgaver og igangværende afstemninger vises fuldt; færdige opgaver foldes sammen til én linje
      const active = (q) => !isClosed(q) || q.vote_state === "open";
      const open = qs.filter(active), done = qs.filter((q) => !active(q)).reverse();
      for (const q of open) sec.appendChild(questionCard(q));
      if (done.length) {
        if (open.length) sec.appendChild(el("p", { class: "past-head", text: "Tidligere opgaver" }));
        for (const q of done) {
          if (expandedPast.has(q.id)) {
            sec.appendChild(el("button", { class: "past-row open", onclick: () => { expandedPast.delete(q.id); render(true); } }, [
              el("span", { class: "past-title", text: pastTitle(q) }), el("span", { class: "past-chev", text: "▲" })]));
            sec.appendChild(questionCard(q));
          } else {
            sec.appendChild(el("button", { class: "past-row", onclick: () => { expandedPast.add(q.id); render(true); } }, [
              el("span", { class: "past-title", text: pastTitle(q) }),
              el("span", { class: "past-sum", text: pastSummary(q) }),
              el("span", { class: "past-chev", text: "▼" })]));
          }
        }
      }
      main.appendChild(sec);
    }
  }

  const expandedPast = new Set();
  const KIND_ICON = { quiz: "❓", poll: "🗳️", text: "✍️", photo: "📸", info: "ℹ️" };
  function pastTitle(q) {
    return (q.target_player_id ? "🕵️ " : (KIND_ICON[q.kind] || "•") + " ") + (q.title || (q.prompt ? q.prompt.split("\n")[0].slice(0, 50) : KIND_LABEL[q.kind] || "Opgave"));
  }
  function pastSummary(q) {
    const mine = S.mine.get(q.id);
    const first = (id) => playerName(id).split(" ")[0];
    if (q.kind === "quiz") {
      const opts = Array.isArray(q.options) ? q.options : [];
      const right = q.reveal !== null && q.reveal !== undefined ? opts[q.reveal] : null;
      const mineTxt = !mine ? "Du svarede ikke" : mine.answer === String(q.reveal) ? "✅ Du svarede rigtigt" : "❌ Du svarede forkert";
      return (right !== null && right !== undefined ? "Svar: " + right + " · " : "") + mineTxt;
    }
    if (q.vote_state === "closed") {
      const v = S.votes.get(q.id);
      const res = v ? [...v.results].sort((a, b) => b.votes - a.votes) : [];
      const top = res.length ? res[0].votes : 0;
      const win = res.filter((r) => r.votes === top && top > 0).map((r) => first(r.target));
      return win.length ? "🏆 " + win.join(", ") : "Ingen stemmer";
    }
    if (q.kind === "poll" && q.tally) {
      const opts = Array.isArray(q.options) ? q.options : [];
      const best = Object.entries(q.tally).sort((a, b) => b[1] - a[1])[0];
      return best ? "Flest stemmer: " + (opts[Number(best[0])] || best[0]) : "Lukket";
    }
    if (q.target_player_id && q.target_player_id !== me) return "Secret Mission for " + first(q.target_player_id);
    if (q.target_player_id) return "Din Secret Mission" + (q.mission_result === "done" ? " · ✅ Fuldført" : q.mission_result === "failed" ? " · ❌ Ikke fuldført" : mine ? " · ✅ Afleveret" : "");
    if (q.kind === "info") return "";
    return mine ? "✅ Du deltog" : "Du deltog ikke";
  }

  const isClosed = (q) => q.closed || (q.close_at && Date.parse(q.close_at) <= Date.now());

  // Tydelig kvittering: svaret er modtaget (og om det kan rettes)
  function receivedLine(q, mine, what) {
    if (!mine || !mine.created_at) return null;
    const hm = (iso) => new Date(iso).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }).replace(".", ":");
    const oneShot = q.kind === "quiz" || q.lock_answer || isClosed(q);
    const tail = oneShot ? " – det er låst 🔒" : q.close_at ? " – du kan rette det indtil kl. " + hm(q.close_at) + "." : " – du kan rette det, indtil opgaven lukker.";
    return el("p", { class: "received", text: "✅ " + what + " er modtaget kl. " + hm(mine.created_at) + tail });
  }

  function deadlineText(q) {
    if (!q.close_at || isClosed(q) || q.kind === "info") return null;
    const ms = Date.parse(q.close_at) - Date.now();
    const d = new Date(q.close_at);
    const at = d.toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "short" }) + " kl. " + d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });
    const oneShot = q.kind === "quiz" || q.lock_answer;
    const orAll = !oneShot ? "" : q.target_player_id ? " – eller når du har " + (q.kind === "photo" ? "afleveret" : "svaret") : " – eller når alle har " + (q.kind === "photo" ? "afleveret" : q.kind === "poll" ? "stemt" : "svaret");
    if (ms < 3600000) return "⏰ Lukker om " + Math.max(1, Math.round(ms / 60000)) + " min" + orAll;
    if (ms < 86400000) return "⏰ Lukker kl. " + d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }).replace(".", ":") + orAll;
    return "⏰ Deadline " + at + orAll;
  }

  // Secret Mission: kun til én spiller
  function secretBanner(q) {
    if (!q.target_player_id) return null;
    if (q.target_player_id === me || PREVIEW_ID) return el("div", { class: "secret-banner" }, [
      el("div", { class: "secret-big", text: "🕵️ SECRET MISSION" }),
      el("div", { class: "secret-small", text: q.mission_result === "done" ? "✅ Fuldført – Masteren har godkendt fuldførelsen af din mission!" : q.mission_result === "failed" ? "❌ Ikke fuldført – Masteren har ikke godkendt fuldførelsen af din mission" : "Kun til dig – de andre ved ikke noget om den. Hold tæt! 🤫" + (q.kind === "info" ? " Masteren holder øje og registrerer, når den er fuldført." : "") })
    ]);
    return el("div", { class: "secret-banner revealed" }, [
      el("div", { class: "secret-big", text: "🕵️ SECRET MISSION AFSLØRET" }),
      el("div", { class: "secret-small", text: playerName(q.target_player_id).split(" ")[0] + " havde denne hemmelige mission" })
    ]);
  }

  function timedIntro(q) {
    const card = el("article", { class: "card q q-" + q.kind + " timed-intro" + (q.target_player_id ? " secret" : "") });
    if (q.target_player_id) card.appendChild(secretBanner(q));
    card.appendChild(el("div", { class: "q-head" }, [
      el("span", { class: "tag", text: KIND_LABEL[q.kind] || q.kind }),
      q.points ? el("span", { class: "pts", text: q.points + " point" + ((q.kind === "photo" || q.kind === "text") ? " for at aflevere" : "") }) : null,
      el("span", { class: "status", text: "⏱️ " + q.time_limit + " sek" })
    ]));
    if (q.title) card.appendChild(el("h3", { class: "q-title center", text: q.title }));
    if (q.intro_text) card.appendChild(el("div", { class: "intro-text prewrap" }, [document.createTextNode(q.intro_text)]));
    card.appendChild(el("div", { class: "big-emoji", text: "⏱️" }));
    card.appendChild(el("p", { class: "prompt center", text: "Du har " + q.time_limit + " sekunder til at svare." }));
    card.appendChild(el("p", { class: "small muted center", text: "Opgaven vises først, når du trykker Start. Timeren kan ikke stoppes eller startes forfra – så vær klar!" }));
    const dl = deadlineText(q);
    if (dl) card.appendChild(el("p", { class: "deadline center", text: dl }));
    card.appendChild(el("button", { class: "btn wide", text: "Start", onclick: async (e) => {
      if (PREVIEW_ID) { previewState = "started"; return renderPreview(); }
      e.target.disabled = true;
      const { error } = await db.rpc("start_question", { p_question: q.id, p_player: me });
      if (error) toast(error.message && error.message.includes("ikke åben") ? "Opgaven er lukket 🔒" : "Kunne ikke starte. Prøv igen.", "bad");
      load();
    } }));
    return card;
  }

  function myTimeText(q, mine) {
    if (!q.time_limit || !q.started_at || !mine) return "";
    const t = Date.parse(mine.created_at || "") || serverNow();
    const secs = (t - Date.parse(q.started_at)) / 1000;
    if (!(secs > 0) || secs > q.time_limit + 5) return "";
    return " ⏱️ Du svarede på " + secs.toFixed(1).replace(".", ",") + " sek.";
  }

  function questionCard(qRaw) {
    const q = Object.assign({}, qRaw, { closed: isClosed(qRaw) });
    if (q.time_limit && !q.started_at && !q.closed) return timedIntro(q);
    const up = timeUp(q);
    const mine = S.mine.get(q.id);
    const quizDone = q.kind === "quiz" && !!mine;
    const locked = q.closed || up || quizDone;
    const card = el("article", { class: "card q q-" + q.kind + (q.closed && !q.vote_state && q.kind !== "poll" ? " closed" : "") + (q.vote_state ? " voting" : "") + (q.target_player_id ? " secret" : ""), "data-qid": String(q.id) });
    if (q.target_player_id) card.appendChild(secretBanner(q));
    card.appendChild(el("div", { class: "q-head" }, [
      el("span", { class: "tag", text: KIND_LABEL[q.kind] || q.kind }),
      q.points ? el("span", { class: "pts", text: q.points + " point" + ((q.kind === "photo" || q.kind === "text") ? " for at aflevere" : "") }) : null,
      el("span", { class: "status", text: q.kind === "info" ? "" : (q.kind === "poll" && !q.closed) ? (mine ? "✅ Stemt" : "🗳️ Stem nu") : q.vote_state === "open" ? "🗳️ Afstemning" : q.vote_state === "closed" ? "🏆 Resultat" : q.closed ? "🔒 Lukket" : up ? (mine ? "✅ Svaret" : "⏰ Tiden er gået") : mine ? "✅ Svaret" : "⏳ Åben" })
    ]));
    if (q.time_limit && q.started_at && !locked) {
      card.appendChild(el("div", { class: "timer", "data-ends": String(endsAt(q)), text: "⏱️ " + Math.ceil((endsAt(q) - serverNow()) / 1000) + " sek" }));
    }
    if (quizDone && !q.closed) card.appendChild(el("p", { class: "locked-note", text: "🔒 Dit svar er afgivet og låst. Du ser, om det var rigtigt, når quizzen lukker" + (q.close_at ? " kl. " + new Date(q.close_at).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }).replace(".", ":") : "") + " – eller når alle har svaret." + myTimeText(q, mine) }));
    else if (up && !q.closed) card.appendChild(el("p", { class: "deadline", text: mine ? "⏰ Tiden er gået – dit svar er gemt." : "⏰ Tiden er gået – du nåede ikke at svare." }));
    if (q.title) card.appendChild(el("h3", { class: "q-title", text: q.title }));
    card.appendChild(richText("prompt", q.prompt));
    const yt = youtubeEmbed(q.prompt);
    if (yt) card.appendChild(yt);
    const dl = deadlineText(q);
    if (dl) card.appendChild(el("p", { class: "deadline", text: dl }));
    const oneShot = q.kind === "quiz" || q.lock_answer;
    const shotDone = oneShot && !!mine && !q.closed;
    if (q.kind !== "info" && q.kind !== "quiz" && !q.closed && !up && !(mine && (q.kind === "text" || (q.kind === "photo" && mine.photo_url)))) card.appendChild(el("p", { class: "answer-rule", text: oneShot
      ? (shotDone ? "🔒 Dit svar er afgivet og låst." : "🔒 Ét forsøg – dit svar låses, når du sender det.")
      : "✏️ Du kan rette dit svar, indtil opgaven lukker." }));
    const m = media(q.media_url, q.media_type);
    if (m) card.appendChild(m);

    if (q.kind === "quiz") {
      const opts = Array.isArray(q.options) ? q.options : [];
      const box = el("div", { class: "opts" });
      opts.forEach((o, i) => {
        let cls = "opt";
        if (mine && mine.answer === String(i)) cls += " chosen";
        if (q.closed && q.reveal === i) cls += " correct";
        if (q.closed && mine && mine.answer === String(i) && q.reveal !== i && q.reveal !== null) cls += " wrong";
        box.appendChild(el("button", {
          class: cls, disabled: locked,
          onclick: () => submit(q, String(i), null)
        }, String(o)));
      });
      if (!locked) card.appendChild(el("p", { class: "small muted", text: "Tryk på dit svar – du kan ikke fortryde." }));
      card.appendChild(box);
      if (q.closed && q.reveal !== null && q.reveal !== undefined) {
        const right = S.answers.filter((a) => a.question_id === q.id && a.answer === String(q.reveal)).map((a) => playerName(a.player_id).split(" ")[0]);
        card.appendChild(el("p", { class: "small muted", text: right.length ? "Rigtigt svar: " + right.join(", ") : "Ingen svarede rigtigt 😬" }));
      }
    } else if (q.kind === "poll") {
      const opts = Array.isArray(q.options) ? q.options : [];
      const myName = playerName(me);
      if (!q.closed) {
        const box = el("div", { class: "opts" });
        opts.forEach((o, i) => {
          const self = !q.allow_self_vote && String(o) === myName;
          box.appendChild(el("button", {
            class: "opt" + (mine && mine.answer === String(i) ? " chosen" : "") + (self ? " self" : ""),
            disabled: locked || self || shotDone,
            onclick: () => submit(q, String(i), null)
          }, String(o) + (self ? " (dig)" : "")));
        });
        card.appendChild(box);
        card.appendChild(el("p", { class: "small muted", text: (mine && !oneShot ? "Du har stemt – du kan skifte, indtil afstemningen lukker. " : "") + "Stemmerne er hemmelige. Resultatet vises, når masteren lukker." }));
      } else {
        const tally = q.tally || {};
        const rows = opts.map((o, i) => ({ o, n: Number(tally[String(i)] || 0), i })).sort((x, y) => y.n - x.n);
        const total = rows.reduce((s, r) => s + r.n, 0) || 1;
        const top = rows.length ? rows[0].n : 0;
        card.appendChild(el("p", { class: "vote-head", text: "🏆 Resultat" }));
        for (const r of rows) {
          card.appendChild(el("div", { class: "poll-res" + (r.n && r.n === top ? " win" : "") + (mine && mine.answer === String(r.i) ? " mine" : "") }, [
            el("div", { class: "poll-bar", style: "width:" + Math.round((r.n / total) * 100) + "%" }),
            el("span", { class: "poll-label", text: (r.n && r.n === top ? "🏆 " : "") + r.o }),
            el("b", { text: String(r.n) })
          ]));
        }
      }
    } else if (q.kind === "text") {
      if (!q.closed && (up || shotDone)) {
        if (mine) card.appendChild(el("p", { class: "mine", text: "Dit svar: " + (mine.answer || "") }));
        if (mine) { const rl = receivedLine(q, mine, "Dit svar"); if (rl) card.appendChild(rl); }
      } else if (q.closed) {
        if (mine) card.appendChild(el("p", { class: "mine", text: "Dit svar: " + (mine.answer || "") }));
        if (mine) { const rl = receivedLine(q, mine, "Dit svar"); if (rl) card.appendChild(rl); }
        const all = S.answers.filter((a) => a.question_id === q.id);
        if (all.length && !(q.vote_enabled && q.vote_state)) {
          const hm = (t) => new Date(t).toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }).replace(".", ":");
          card.appendChild(el("ul", { class: "answers" }, [...all].sort((x, y) => new Date(x.created_at) - new Date(y.created_at)).map((a) =>
            el("li", {}, [el("b", { text: playerName(a.player_id).split(" ")[0] + ": " }), a.answer || "",
              a.created_at ? el("span", { class: "ans-time", text: " · kl. " + hm(a.created_at) }) : null]))));
        }
      } else {
        const rl = receivedLine(q, mine, "Dit svar");
        if (rl) card.appendChild(rl);
        const ta = el("textarea", { rows: 2, maxlength: 1000, placeholder: "Skriv dit svar…" });
        keepDraft(ta, "a" + q.id, mine ? mine.answer || "" : "");
        ta.addEventListener("blur", () => setTimeout(() => { if (deferred) render(); }, 300));
        card.appendChild(ta);
        card.appendChild(el("button", { class: "btn", text: mine ? "Opdatér svar" : "Send svar", onclick: () => {
          const v = ta.value.trim();
          if (!v) return toast("Skriv noget først 😉");
          drafts.delete("a" + q.id);
          ta.blur();
          submit(q, v, null);
        } }));
      }
    } else if (q.kind === "photo") {
      const what = mine && isVideoUrl(mine.photo_url) ? "Din video" : "Dit billede";
      if (mine && mine.photo_url) card.appendChild(answerMedia(mine.photo_url, "media mine-photo"));
      if (mine && mine.photo_url && !q.closed) card.appendChild(receivedLine(q, mine, what));
      if (mine && mine.answer && (q.closed || shotDone)) card.appendChild(el("p", { class: "mine", text: "💬 " + mine.answer }));
      if (!locked && !shotDone) {
        // Valgfri kommentar til billedet/videoen
        const cap = el("textarea", { rows: 2, maxlength: 500, placeholder: "Skriv en kommentar til dit billede/video (valgfrit)…" });
        keepDraft(cap, "c" + q.id, mine ? mine.answer || "" : "");
        cap.addEventListener("blur", () => setTimeout(() => { if (deferred) render(); }, 300));
        card.appendChild(cap);
        if (mine && mine.photo_url) {
          card.appendChild(el("button", { class: "btn small ghost", text: "💬 Gem kommentar", onclick: () => {
            cap.blur();
            submit(q, cap.value.trim(), null, true).then(() => toast("Kommentar gemt 💬"));
          } }));
        }
        const input = el("input", { type: "file", accept: "image/*,video/*", class: "file" });
        const label = el("label", { class: "btn" }, [mine && mine.photo_url ? "📸 Skift billede/video" : "📸 Tag eller vælg billede/video", input]);
        input.addEventListener("change", async () => {
          const f = input.files && input.files[0];
          if (!f) return;
          const isVid = (f.type || "").startsWith("video/");
          if (isVid && f.size > 50 * 1024 * 1024) { input.value = ""; return toast("Videoen er for stor (maks. 50 MB). Optag en kortere video.", "bad"); }
          busy = true;
          label.classList.add("loading-btn");
          label.firstChild.textContent = isVid ? "Uploader video…" : "Uploader…";
          try {
            const takenAt = isVid ? null : await readTakenAt(f);
            const url = await upload("photos", f, "q" + q.id + "-p" + me);
            await submit(q, cap.value.trim(), url, true);
            if (takenAt) await db.rpc("set_photo_taken", { p_question: q.id, p_player: me, p_taken_at: takenAt });
            toast((isVid ? "Video" : "Billede") + (q.lock_answer ? " sendt og låst 🔒" : " modtaget ✅"));
          } catch (e) {
            console.error(e);
            toast("Upload fejlede. Prøv igen.", "bad");
          } finally {
            busy = false;
            if (document.activeElement) document.activeElement.blur();
            render(true);
          }
        });
        card.appendChild(label);
      }
    }
    if (q.vote_enabled && q.vote_state) card.appendChild(voteSection(q));
    const ps = pointsSection(q);
    if (ps) card.appendChild(ps);
    return card;
  }

  // Offentliggjorte point for opgaven (inkl. afstemningsvindere og masterens kommentarer)
  function pointsSection(q) {
    if (!isClosed(q) || q.vote_state === "open") return null;
    const base = (q.title || "").trim();
    const mine = (S.points || []).filter((p) => p.question_id === q.id
      || (base && p.question_id === null && (p.reason || "").startsWith(base + " · ")));
    if (!mine.length) return null;
    const by = new Map();
    const sgn = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n);
    for (const p of [...mine].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
      const r = by.get(p.player_id) || { pid: p.player_id, sum: 0, lines: [] };
      r.sum += p.amount;
      let d = p.reason || "";
      if (base && d.startsWith(base)) d = d.slice(base.length).replace(/^\s*·\s*/, "");
      r.lines.push(sgn(p.amount) + " · " + (d || "Point for opgaven"));
      by.set(p.player_id, r);
    }
    const rows = [...by.values()].sort((a, b) => b.sum - a.sum);
    const medal = ["🥇", "🥈", "🥉"];
    const box = el("div", { class: "pts-box" }, [el("b", { class: "pts-head", text: "🏅 Point fra opgaven" })]);
    rows.forEach((r, i) => {
      const firstPlace = rows.filter((x) => x.sum > r.sum).length;
      box.appendChild(el("div", { class: "pts-row" + (r.pid === me ? " me" : "") }, [
        el("div", { class: "pts-main" }, [
          el("span", { class: "pts-medal", text: r.sum > 0 && firstPlace < 3 ? medal[firstPlace] : "" }),
          el("b", { class: "pts-name", text: playerName(r.pid).split(" ")[0] }),
          el("span", { class: "pts-sum " + (r.sum < 0 ? "neg" : ""), text: sgn(r.sum) + " point" })
        ]),
        r.lines.length > 1 || !/Point for opgaven$/.test(r.lines[0]) ? el("div", { class: "pts-lines", text: r.lines.join("\n") }) : null
      ]));
    });
    return box;
  }

  function voteSection(q) {
    const v = S.votes.get(q.id) || { mine: null, voters: 0, results: [] };
    const entries = S.answers.filter((a) => a.question_id === q.id && (a.photo_url || a.answer));
    const box = el("div", { class: "vote" });
    if (q.vote_state === "open") {
      box.appendChild(el("p", { class: "vote-head", text: "🗳️ Stem på din favorit" + (q.allow_self_vote ? "" : " – du kan ikke stemme på dig selv") }));
      if (!entries.length) box.appendChild(el("p", { class: "small muted", text: "Ingen bidrag at stemme på." }));
      const grid = el("div", { class: "vote-grid" });
      for (const a of entries) {
        const own = a.player_id === me;
        const chosen = v.mine === a.player_id;
        const blocked = own && !q.allow_self_vote;
        grid.appendChild(el("div", { class: "vote-item" + (chosen ? " chosen" : "") }, [
          a.photo_url ? (isVideoUrl(a.photo_url) ? answerMedia(a.photo_url, "vote-media") : el("a", { href: a.photo_url, target: "_blank", rel: "noopener" }, [el("img", { src: a.photo_url, alt: "", loading: "lazy" })])) : el("p", { class: "vote-text", text: a.answer }),
          a.photo_url && a.answer ? el("p", { class: "vote-caption", text: "💬 " + a.answer }) : null,
          el("div", { class: "vote-name", text: playerName(a.player_id).split(" ")[0] + (own ? " (dig)" : "") }),
          el("button", {
            class: "btn small " + (chosen ? "" : "ghost"), disabled: blocked,
            text: blocked ? "Dit bidrag" : chosen ? "✓ Din stemme" : "Stem",
            onclick: async () => {
              const { error } = await db.rpc("cast_vote", { p_question: q.id, p_voter: me, p_target: a.player_id });
              if (error) toast((error.message || "").includes("dig selv") ? "Du kan ikke stemme på dig selv 😉" : (error.message || "").includes("ikke åben") ? "Afstemningen er lukket" : "Kunne ikke stemme", "bad");
              else toast("Stemme afgivet 🗳️");
              load();
            }
          })
        ]));
      }
      box.appendChild(grid);
      box.appendChild(el("p", { class: "small muted", text: v.voters + " har stemt indtil videre. Du kan skifte stemme, indtil " + (q.vote_close_at ? "afstemningen lukker " + fmtDayTime(q.vote_close_at) + "." : "masteren lukker afstemningen.") }));
    } else if (q.vote_state === "closed") {
      const res = [...v.results].sort((x, y) => y.votes - x.votes);
      const top = res.length ? res[0].votes : 0;
      box.appendChild(el("p", { class: "vote-head", text: "🏆 Resultat af afstemningen" }));
      if (!res.length) box.appendChild(el("p", { class: "small muted", text: "Ingen stemmer." }));
      for (const r of res) {
        const a = entries.find((x) => x.player_id === r.target);
        box.appendChild(el("div", { class: "vote-res" + (r.votes === top ? " win" : "") }, [
          a && a.photo_url ? answerMedia(a.photo_url, "") : null,
          el("div", { class: "grow" }, [
            el("b", { text: (r.votes === top ? "🏆 " : "") + playerName(r.target).split(" ")[0] }),
            a && a.answer ? el("div", { class: "vote-res-text", text: a.answer }) : null
          ]),
          el("span", { text: r.votes + (r.votes === 1 ? " stemme" : " stemmer") })
        ]));
      }
    }
    return box;
  }

  async function submit(q, answer, photo, quiet) {
    if (PREVIEW_ID) { S.mine.set(q.id, { question_id: q.id, answer: answer, photo_url: photo, created_at: new Date(serverNow()).toISOString() }); previewState = "answered"; return renderPreview(); }
    const { error } = await db.rpc("submit_answer", {
      p_question: q.id, p_player: me, p_answer: answer, p_photo: photo
    });
    if (error) {
      const m = error.message || "";
      toast(m.includes("låst") ? "Dit svar er allerede afgivet 🔒" : m.includes("ikke åben") ? "Opgaven er lukket 🔒" : m.includes("Tiden er gået") ? "⏰ Tiden er gået" : "Kunne ikke sende. Prøv igen.", "bad");
      return load();
    }
    const prev = S.mine.get(q.id) || {};
    S.mine.set(q.id, { question_id: q.id, answer: answer !== null ? answer : prev.answer, photo_url: photo || prev.photo_url, created_at: prev.created_at && q.kind !== "quiz" ? prev.created_at : new Date(serverNow()).toISOString() });
    if (!quiet && q.kind !== "photo") toast(q.kind === "quiz" || q.lock_answer ? "Svar afgivet og låst 🔒" : q.kind === "poll" ? "Stemme afgivet 🗳️" : "Svar sendt ✅");
    render();
    load();
  }

  function renderMsgs() {
    localStorage.setItem("hh_seen_msg", String(S.messages[0] ? S.messages[0].id : 0));
    localStorage.setItem("hh_read_msg", String(Math.max(masterRead(), Number(localStorage.getItem("hh_read_msg")) || 0)));
    renderBadge();
    main.appendChild(el("h2", { class: "page-title", text: "Beskeder" }));
    if (me) { const th = taskHint(); if (th) main.appendChild(th); main.appendChild(composeCard()); }
    if (!S.messages.length) main.appendChild(el("p", { class: "muted", text: "Ingen beskeder endnu." }));
    for (const m of S.messages) {
      const fromPlayer = !!m.player_id;
      main.appendChild(el("div", { class: "card msg " + (fromPlayer ? "msg-player" : "msg-master") }, [
        el("div", { class: "msg-head" }, [
          el("span", { class: "msg-from", text: fromPlayer ? "💬 " + playerName(m.player_id) : "📣 Masteren" }),
          el("time", { text: fmtDayTime(m.created_at) })
        ]),
        m.body ? richText("msg-body", m.body) : null,
        youtubeEmbed(m.body),
        media(m.media_url, m.media_type),
        fromPlayer && m.player_id === me ? el("button", { class: "link dark small", text: "Slet min besked", onclick: async () => {
          if (!confirm("Slet din besked?")) return;
          const { error } = await db.rpc("player_delete_message", { p_player: me, p_id: m.id });
          if (error) return toast("Kunne ikke slette", "bad");
          await load(); render(true);
        } }) : null
      ]));
    }
  }

  let draftMsg = "";
  function composeCard() {
    const ta = el("textarea", { rows: 2, maxlength: 500, placeholder: "Skriv en besked til de andre…" });
    ta.value = draftMsg;
    const count = el("span", { class: "sub", text: draftMsg.length + "/500" });
    ta.addEventListener("input", () => { draftMsg = ta.value; count.textContent = ta.value.length + "/500"; });
    let file = null;
    const fileIn = el("input", { type: "file", accept: "image/*,video/*", class: "file" });
    const fileLabel = el("label", { class: "btn small ghost" }, ["📎 Billede/video", fileIn]);
    const fileName = el("span", { class: "sub" });
    fileIn.addEventListener("change", () => { file = fileIn.files && fileIn.files[0]; fileName.textContent = file ? "Vedhæftet ✓" : ""; });
    const sendBtn = el("button", { class: "btn small", text: "Send", onclick: async () => {
      const body = ta.value.trim();
      if (!body && !file) return toast("Skriv noget eller vedhæft et billede");
      busy = true; sendBtn.disabled = true; sendBtn.textContent = "Sender…";
      try {
        let url = "", type = "";
        if (file) {
          url = await upload("photos", file, "msg-p" + me);
          type = file.type && file.type.startsWith("video") ? "video" : "image";
        }
        const { error } = await db.rpc("player_message", { p_player: me, p_body: body, p_media_url: url, p_media_type: type });
        if (error) throw error;
        draftMsg = "";
        toast("Besked sendt 💬");
      } catch (e) {
        console.error(e);
        toast("Kunne ikke sende. Prøv igen.", "bad");
      } finally {
        busy = false;
        if (document.activeElement) document.activeElement.blur();
        await load();
        render(true);
      }
    } });
    const sugg = window.HH.mentionSuggest(ta, S.players.filter((p) => p.id !== me).map((p) => p.name.split(" ")[0]).concat(["Masteren"]),
      () => { draftMsg = ta.value; count.textContent = ta.value.length + "/500"; });
    return el("div", { class: "card form compose" }, [
      ta,
      sugg,
      el("div", { class: "row" }, [fileLabel, fileName, el("span", { class: "grow" }), count, sendBtn])
    ]);
  }

  // "Dagens program" på selve dagen, ellers fx "Program lørdag d. 12. december"
  function programTitle(startIso) {
    const d = new Date(startIso || "2026-12-12T09:10:00+01:00");
    if (isNaN(d)) return "Program";
    if (d.toDateString() === new Date().toDateString()) return "Dagens program";
    return "Program " + d.toLocaleDateString("da-DK", { weekday: "long" }) + " d. " + d.toLocaleDateString("da-DK", { day: "numeric", month: "long" });
  }

  function renderProgram() {
    main.appendChild(el("h2", { class: "page-title", text: programTitle(S.settings.start_at) }));
    const list = el("ol", { class: "timeline" });
    for (const s of S.stops) {
      list.appendChild(el("li", {}, [
        el("time", { text: s.time_label }),
        el("div", {}, [el("b", { text: s.title }), s.teaser ? el("p", { class: "muted", text: s.teaser }) : null,
          s.address ? el("a", { class: "btn small ghost map-btn", href: HH.mapsUrl(s.address), target: "_blank", rel: "noopener", text: "📍 Åbn i kort" }) : null])
      ]));
    }
    list.appendChild(el("li", { class: "locked", text: "🔒 Mere afsløres undervejs…" }));
    main.appendChild(list);
  }

  // Henvisning: åben billedopgave skal afleveres under Nu – ikke her
  function taskHint() {
    const qs = S.questions.filter((x) => x.kind === "photo" && !isClosed(x) && (!x.target_player_id || x.target_player_id === me));
    if (!qs.length) return null;
    const nm = (q) => "\"" + (q.title || "opgaven") + "\"";
    const goto = (q) => () => {
      switchTab("now");
      setTimeout(() => { const c = document.querySelector('[data-qid="' + q.id + '"]'); if (c) c.scrollIntoView({ behavior: "smooth", block: "start" }); }, 150);
    };
    const todo = qs.filter((q) => { const m = S.mine.get(q.id); return !(m && m.photo_url); });
    if (!todo.length) return el("div", { class: "task-hint done" }, [
      el("div", { text: "✅ Du har afleveret til " + (qs.length > 1 ? "opgaverne " : "opgaven ") + qs.map(nm).join(" og ") + ". Det, du lægger op her, tæller ikke med." })
    ]);
    return el("div", { class: "task-hint" }, [
      el("div", { text: todo.length > 1
        ? "📸 Er det til en opgave? Så skal det afleveres under Nu – det, der lægges op her, tæller ikke. Åbne opgaver:"
        : "📸 Er det til opgaven " + nm(todo[0]) + "? Så skal det afleveres under Nu – det, der lægges op her, tæller ikke." }),
      ...todo.map((q) => el("button", { class: "btn small", text: (todo.length > 1 ? (q.title || "Opgave") + " " : "Gå til opgaven ") + "→", onclick: goto(q) }))
    ]);
  }


  function renderPhotos() {
    main.appendChild(el("h2", { class: "page-title", text: "Billeder" }));
    const th = taskHint();
    if (th) main.appendChild(th);

    // Del et billede fra dagen
    const caption = keepDraft(el("input", { type: "text", maxlength: 200, placeholder: "Skriv en tekst (valgfrit)" }), "photocap", "");
    const input = el("input", { type: "file", accept: "image/*", class: "file" });
    const label = el("label", { class: "btn" }, ["📸 Tag eller vælg billede", input]);
    input.addEventListener("change", async () => {
      const f = input.files && input.files[0];
      if (!f) return;
      busy = true;
      label.classList.add("loading-btn");
      label.firstChild.textContent = "Uploader…";
      try {
        const url = await upload("photos", f, "dag-p" + me);
        const { error } = await db.rpc("share_photo", { p_player: me, p_url: url, p_caption: caption.value.trim() });
        if (error) throw error;
        toast("Billedet er delt 📸");
      } catch (e) {
        console.error(e);
        toast("Upload fejlede. Prøv igen.", "bad");
      } finally {
        busy = false;
        if (document.activeElement) document.activeElement.blur();
        caption.value = ""; drafts.delete("photocap");
        await load();
        render(true);
      }
    });
    main.appendChild(el("div", { class: "card form" }, [
      el("b", { text: "Del et billede fra dagen" }),
      caption, label
    ]));

    // Frie billeder + billeder fra lukkede opgaver
    const items = [
      ...(S.photos || []).map((p) => ({ url: p.url, player: p.player_id, text: p.caption, at: p.created_at, id: p.id, own: p.player_id === me })),
      ...S.answers.filter((a) => a.photo_url).map((a) => {
        const q = S.questions.find((x) => x.id === a.question_id);
        return { url: a.photo_url, player: a.player_id, text: (q ? (q.title || q.prompt || "") : "") + (a.answer ? " · 💬 " + a.answer : ""), at: a.created_at, task: true };
      })
    ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

    if (!items.length) {
      main.appendChild(el("p", { class: "muted light", text: "Ingen billeder endnu" }));
      return;
    }
    const grid = el("div", { class: "grid" });
    for (const it of items) {
      grid.appendChild(el("figure", {}, [
        isVideoUrl(it.url) ? answerMedia(it.url, "") : el("a", { href: it.url, target: "_blank", rel: "noopener" }, [el("img", { src: it.url, alt: "", loading: "lazy" })]),
        el("figcaption", {}, [
          el("b", { text: playerName(it.player).split(" ")[0] }),
          it.text ? el("span", { text: it.text }) : null,
          it.own ? el("button", { class: "link dark", text: "Slet", onclick: async () => {
            if (!confirm("Slet dit billede?")) return;
            await db.rpc("delete_my_photo", { p_player: me, p_id: it.id });
            load();
          } }) : null
        ])
      ]));
    }
    main.appendChild(grid);
  }

  function totals() {
    const t = new Map(S.players.map((p) => [p.id, 0]));
    for (const p of S.points) t.set(p.player_id, (t.get(p.player_id) || 0) + p.amount);
    return [...t.entries()].map(([id, pts]) => ({ id, pts, name: playerName(id) })).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
  }

  const openSpec = new Set();
  function renderScore() {
    main.appendChild(el("h2", { class: "page-title", text: "Stilling" }));
    const at = S.settings.score_published_at;
    const atT = (() => { if (!at) return NaN; let t = Date.parse(at); if (isNaN(t)) t = Date.parse(String(at).replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")); return t; })();
    main.appendChild(el("p", { class: "page-sub", text: S.points.length && !isNaN(atT) ? "Opdateret " + fmtDayTime(new Date(atT).toISOString()) + " · masteren offentliggør nye point undervejs" : "Stillingen offentliggøres af masteren, aka Jacob, undervejs..." }));
    const retired = new Set(S.players.filter((p) => p.retired_at).map((p) => p.id));
    const allRows = totals();
    const rows = allRows.filter((r) => !retired.has(r.id));
    const outRows = allRows.filter((r) => retired.has(r.id));
    const medals = ["🥇", "🥈", "🥉"];
    let rank = 0, prev = null;
    const board = el("ol", { class: "board" });
    const minPts = rows.length ? rows[rows.length - 1].pts : 0;
    const maxPts = rows.length ? rows[0].pts : 0;
    const anyPoints = rows.length > 1 && minPts < maxPts;
    const firstTitles = ["Førerens trone", "Ubestridt mester", "Kongen af julefrokosten"];
    rows.forEach((r, i) => {
      if (r.pts !== prev) { rank = i; prev = r.pts; }
      const isTop = anyPoints && r.pts === maxPts;
      const last = anyPoints && r.pts === minPts;
      const cls = (r.id === me ? "me " : "") + (isTop ? "top " : "") + (last ? "last" : "");
      const isOpen = openSpec.has(r.id);
      board.appendChild(el("li", { class: cls + " clickable" + (isOpen ? " open" : ""), onclick: () => { isOpen ? openSpec.delete(r.id) : openSpec.add(r.id); render(); } }, [
        el("span", { class: "rank", text: isTop ? "👑" : last ? "💩" : medals[rank] || String(rank + 1) }),
        el("span", { class: "name" }, [
          r.name,
          isTop ? el("small", { class: "tag-line", text: "🏆 " + (((S.players.find((x) => x.id === r.id) || {}).leader_text) || S.settings.first_title || firstTitles[(r.id || 0) % firstTitles.length]) }) : null,
          last ? el("small", { class: "tag-line", text: ((S.players.find((x) => x.id === r.id) || {}).last_text) || S.settings.last_title || "Bundskraber – det er fandme noget lort at ligge her 🪠" }) : null
        ]),
        el("span", { class: "score", text: String(r.pts) }),
        el("span", { class: "chev", text: isOpen ? "▴" : "▾" })
      ]));
      if (isOpen) board.appendChild(el("li", { class: "spec-li" }, [window.HH.pointSpec(S.points.filter((p) => p.player_id === r.id))]));
    });
    main.appendChild(board);
    if (outRows.length) main.appendChild(el("div", { class: "retired-box" }, [
      el("div", { class: "retired-head", text: "🚑 Udgået" }),
      el("ol", { class: "board retired" }, outRows.flatMap((r) => {
        const isOpen = openSpec.has(r.id);
        const li = el("li", { class: (r.id === me ? "me " : "") + "clickable" + (isOpen ? " open" : ""), onclick: () => { isOpen ? openSpec.delete(r.id) : openSpec.add(r.id); render(); } }, [
          el("span", { class: "rank", text: "✝️" }),
          el("span", { class: "name", text: r.name }),
          el("span", { class: "score", text: String(r.pts) }),
          el("span", { class: "chev", text: isOpen ? "▴" : "▾" })
        ]);
        return isOpen ? [li, el("li", { class: "spec-li" }, [window.HH.pointSpec(S.points.filter((p) => p.player_id === r.id))])] : [li];
      }))
    ]));
    main.appendChild(el("p", { class: "small muted center", text: "Tryk på et navn for at se, hvordan pointene er fordelt." }));
    if (S.points.length) {
      main.appendChild(el("h3", { text: "Seneste point" }));
      const when = (iso) => { const d = new Date(iso); return d.getDate() + "/" + (d.getMonth() + 1) + " " + fmtTime(iso); };
      main.appendChild(el("div", { class: "pt-list" }, S.points.slice(0, 30).map((p) => {
        const parts = (p.reason || "").split(" · ");
        const what = parts.shift() || "";
        const detail = parts.join(" · ");
        return el("div", { class: "pt-row" + (p.player_id === me ? " me" : "") }, [
          el("b", { class: "pt-amt " + (p.amount < 0 ? "neg" : "pos"), text: (p.amount > 0 ? "+" : p.amount < 0 ? "−" : "") + Math.abs(p.amount) }),
          el("b", { class: "pt-name", text: playerName(p.player_id).split(" ")[0] }),
          el("div", { class: "pt-why" }, [
            el("span", { class: "pt-what", text: what }),
            detail ? el("span", { class: "pt-detail", text: detail }) : null
          ]),
          el("time", { class: "pt-time", text: when(p.created_at) })
        ]);
      })));
    }
  }

  function switchTab(t) {
    tab = t;
    for (const b of tabsNav.querySelectorAll("button")) b.classList.toggle("active", b.dataset.tab === t);
    window.scrollTo(0, 0);
    render();
  }

  tabsNav.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) switchTab(b.dataset.tab);
  });
  document.addEventListener("focusout", () => setTimeout(() => {
    const a = document.activeElement;
    if (deferred && !(a && main.contains(a) && (a.tagName === "TEXTAREA" || a.tagName === "INPUT"))) render();
  }, 400));

  function tickTimers() {
    let expired = false;
    for (const t of document.querySelectorAll(".timer[data-ends]")) {
      const left = Math.ceil((Number(t.dataset.ends) - serverNow()) / 1000);
      if (left <= 0) { expired = true; continue; }
      t.textContent = "⏱️ " + left + " sek";
      t.classList.toggle("hurry", left <= 10);
    }
    if (expired) {
      if (document.activeElement && main.contains(document.activeElement)) document.activeElement.blur();
      toast("⏰ Tiden er gået!");
      if (navigator.vibrate) navigator.vibrate(400);
      render(true);
    }
  }
  setInterval(() => { tickClock(); tickTimers(); }, 1000);

  // Forhåndsvisning for masteren: ?preview=<opgave-id> – viser opgaven, som spillerne ser den, uden at gemme noget
  let previewQ = null, previewState = "before";
  async function startPreview() {
    tabsNav.hidden = true;
    const pin = localStorage.getItem("hh_pin") || "";
    const { data, error } = await db.rpc("admin_preview_question", { p_pin: pin, p_id: PREVIEW_ID });
    if (error || !data) return showError("Forhåndsvisningen kræver, at du er logget ind som masteren på denne telefon.");
    S.offset = Date.parse(data.server_now) - Date.now();
    previewQ = data;
    renderPreview();
  }
  function renderPreview() {
    const base = previewQ;
    const timed = !!base.time_limit;
    const states = timed ? [["before", "Før Start"], ["started", "Efter Start"], ["answered", "Efter svar"]] : [["before", "Før svar"], ["answered", "Efter svar"]];
    if (previewState === "before") S.mine.delete(base.id);
    if (previewState === "answered" && !S.mine.get(base.id)) {
      const ans = base.kind === "quiz" || base.kind === "poll" ? "0" : base.kind === "text" ? "Eksempel på et svar" : null;
      const started = Date.parse(base.server_now) || serverNow();
      S.mine.set(base.id, { question_id: base.id, answer: ans, photo_url: null, created_at: new Date(started + 12400).toISOString() });
    }
    const startedAt = previewState === "before" ? null : (previewState === "answered" ? base.server_now : new Date(serverNow()).toISOString());
    const q = Object.assign({}, base, { closed: false, reveal: null, vote_state: null, started_at: timed ? startedAt : null, answers_count: 0, tally: null });
    clear(main);
    main.appendChild(el("div", { class: "card preview-bar" }, [
      el("b", { text: "👁️ Forhåndsvisning – sådan ser spillerne opgaven" }),
      el("p", { class: "small muted", text: "Intet bliver gemt, og ingen får besked." }),
      el("div", { class: "row" }, states.map(([k, label]) => el("button", { class: "btn small" + (previewState === k ? "" : " ghost"), text: label, onclick: () => { previewState = k; if (k !== "answered") S.mine.delete(base.id); renderPreview(); } })))
    ]));
    main.appendChild(questionCard(q));
  }

  if (PREVIEW_ID && db) {
    startPreview();
  } else if (!configured) {
    showError("Appen er ikke sat op endnu: indsæt Supabase-nøglerne i config.js.");
  } else if (!db) {
    showError("Kunne ikke indlæse Supabase. Tjek din forbindelse og genindlæs siden.");
  } else if (TEST) {
    // Kun masteren: kræver at man er logget ind i masterdelen i samme browser
    T.pin = localStorage.getItem("hh_pin") || "";
    db.rpc("admin_login", { p_pin: T.pin }).then((r) => {
      if (r.error || r.data !== true || !T.pin) return showError("Testspilleren kræver, at du er logget ind i masterdelen i denne browser. Åbn /admin.html, log ind, og prøv igen.");
      tab = "now";
      load();
      watch(load, 20000);
    });
  } else {
    load();
    watch(load, 20000);
  }
})();
