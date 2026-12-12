// Spillederside
(function () {
  "use strict";
  const { db, configured, el, clear, fmtTime, fmtDayTime, toast, uploadFile, watch, media, KIND_LABEL, youtubeEmbed, richText, answerMedia, isVideoUrl, mediaBusy } = window.HH;

  const main = document.getElementById("main");
  const tabsNav = document.getElementById("tabs");
  let pin = localStorage.getItem("hh_pin") || "";
  let tab = "timeline";
  let D = null;                  // alt data fra admin_dump
  let editing = null;            // { type: 'stop'|'round'|'question', id, round_id?, copyFrom? }
  let editingMsg = null;         // id på beskeden, der rettes
  const openAnswers = new Set(); // spørgsmål hvor svarlisten er foldet ud

  const name = (id) => ((D && D.players.find((p) => p.id === id)) || {}).name || "?";
  const first = (id) => name(id).split(" ")[0];

  // ---------- Tid ----------
  const isPast = (iso) => !!iso && Date.parse(iso) <= Date.now();
  const isFuture = (iso) => !!iso && Date.parse(iso) > Date.now();
  const relEff = (x) => x.released || isPast(x.release_at);
  const closedEff = (q) => q.closed || isPast(q.close_at);
  function fmtWhen(iso) {
    const d = new Date(iso);
    const day = d.toLocaleDateString("da-DK", { weekday: "short", day: "numeric", month: "short" });
    return day + " kl. " + d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });
  }
  function toLocalInput(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function fromLocalInput(v) {
    if (!v) return null;
    const t = new Date(v);
    return isNaN(t) ? null : t.toISOString();
  }
  const plusDay = (iso) => (iso ? new Date(Date.parse(iso) + 86400000).toISOString() : null);

  // ---------- Data ----------
  async function rpc(fn, args) {
    const { data, error } = await db.rpc(fn, Object.assign({ p_pin: pin }, args || {}));
    if (error) {
      console.error(fn, error);
      if ((error.message || "").includes("Forkert PIN")) { logout(); throw error; }
      toast("Fejl: " + (error.message || fn), "bad");
      throw error;
    }
    return data;
  }

  async function load(force) {
    if (!pin) return renderLogin();
    try {
      D = await rpc("admin_dump");
      D.settingsMap = Object.fromEntries(D.settings.map((s) => [s.key, s.value]));
      window.HH.checkVersion(D.settingsMap.app_version);
      render(force);
    } catch (e) { /* toast vist */ }
  }

  function logout() { pin = ""; localStorage.removeItem("hh_pin"); renderLogin(); }

  function renderLogin() {
    tabsNav.hidden = true;
    clear(main);
    const input = el("input", { type: "password", inputmode: "numeric", placeholder: "Masterens PIN", autocomplete: "current-password" });
    const go = async () => {
      const { data, error } = await db.rpc("admin_login", { p_pin: input.value.trim() });
      if (error || !data) return toast("Forkert PIN", "bad");
      pin = input.value.trim();
      localStorage.setItem("hh_pin", pin);
      load(true);
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    main.appendChild(el("section", { class: "hero" }, [
      el("div", { class: "big-emoji", text: "🎩" }), el("h2", { text: "Masteren" }),
      el("p", { class: "muted", text: "Log ind med din PIN." })
    ]));
    main.appendChild(el("div", { class: "card form" }, [input, el("button", { class: "btn", text: "Log ind", onclick: go })]));
  }

  // Kladde til en ny besked – overlever, at siden tegnes om
  let msgDraft = { text: "", when: "", url: "", type: "" };
  let composer = null;
  const composerDirty = () => !!(composer && (composer.ta.value.trim() || composer.when.value || composer.mp.url));
  function saveDraft() {
    if (!composer) return;
    msgDraft = { text: composer.ta.value, when: composer.when.value, url: composer.mp.url, type: composer.mp.type, notify: composer.notif.checked };
  }
  let mediaDeferred = false;
  document.addEventListener("hh-media-idle", () => { if (mediaDeferred) render(); });
  function render(force) {
    tabsNav.hidden = false;
    const a = document.activeElement;
    const typing = a && main.contains(a) && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName);
    // Lad være med at tegne siden om, mens der skrives eller redigeres
    if (!force && mediaBusy()) { mediaDeferred = true; return; }
    mediaDeferred = false;
    if (!force && (typing || editing || editingMsg || tab === "settings" || (tab === "msgs" && composerDirty()))) return;
    saveDraft();
    composer = null;
    const y = window.scrollY;
    clear(main);
    if (tab === "timeline") renderTimeline();
    else if (tab === "control") renderControl();
    else if (tab === "points") renderPoints();
    else if (tab === "msgs") renderMsgs();
    else if (tab === "photos") renderPhotos();
    else if (tab === "settings") renderSettings();
    window.scrollTo(0, y);
    const joined = D.players.filter((p) => p.joined_at).length;
    document.getElementById("who").textContent = joined + "/" + D.players.length + " spillere logget ind";
  }

  async function act(fn, args, okMsg) {
    try { await rpc(fn, args); if (okMsg) toast(okMsg); await load(true); } catch (e) { /* toast vist */ }
  }

  function statusPill(x, isQuestion) {
    if (!relEff(x)) {
      if (isFuture(x.release_at)) return el("span", { class: "pill plan", text: "⏰ " + fmtWhen(x.release_at) });
      return el("span", { class: "pill off", text: "Skjult" });
    }
    if (isQuestion && x.kind !== "info") {
      if (x.vote_state === "open") return el("span", { class: "pill plan", text: "🗳️ Afstemning åben" });
      if (x.vote_state === "closed") return el("span", { class: "pill shut", text: "🏆 Afstemning slut" });
      if (closedEff(x)) return el("span", { class: "pill shut", text: "Lukket" });
      if (isFuture(x.close_at)) return el("span", { class: "pill on", text: "Åben til " + fmtWhen(x.close_at) });
      if (x.time_limit) return el("span", { class: "pill on", text: "Åben · " + x.time_limit + " sek pr. spiller" });
    }
    return el("span", { class: "pill on", text: isQuestion ? "Åben" : "Vist" });
  }

  // ---------- Styring ----------
  const expandedDone = new Set();
  const KIND_ICON = { quiz: "❓", poll: "🗳️", text: "✍️", photo: "📸", info: "ℹ️" };
  function doneTitle(q) {
    return (q.target_player_id ? "🕵️ " : (KIND_ICON[q.kind] || "•") + " ") + (q.title || (q.prompt || "").split("\n")[0].slice(0, 50))
      + (q.release_at ? " · " + new Date(q.release_at).toLocaleDateString("da-DK", { day: "numeric", month: "short" }) : "");
  }
  function doneSummary(q) {
    const joined = D.players.filter((p) => p.joined_at).length;
    const ans = D.answers.filter((a) => a.question_id === q.id && (a.photo_url || (a.answer || "") !== ""));
    if (q.target_player_id) return firstName(q.target_player_id) + " · " + (q.mission_result === "done" ? "✅ Fuldført" : "❌ Ikke fuldført");
    if (q.kind === "info") return "Info";
    const parts = [ans.length + " af " + joined + " svar"];
    if (q.vote_state === "closed") {
      const cnt = {};
      for (const v of (D.votes || []).filter((v) => v.question_id === q.id)) cnt[v.target_id] = (cnt[v.target_id] || 0) + 1;
      const top = Math.max(0, ...Object.values(cnt));
      const win = Object.keys(cnt).filter((k) => cnt[k] === top && top > 0).map((k) => firstName(Number(k)));
      if (win.length) parts.push("🏆 " + win.join(", "));
    }
    if (q.kind === "quiz" && q.correct !== null && q.correct !== undefined) {
      const right = ans.filter((a) => a.answer === String(q.correct)).length;
      parts.push(right + " rigtige");
    }
    return parts.join(" · ");
  }

  function renderControl() {
    const pc = publishCard(false);
    if (pc) main.appendChild(pc);
    // Fire hovedknapper (2x2)
    const lastRound = D.rounds.length ? D.rounds[D.rounds.length - 1].id : null;
    const newQ = editing && editing.type === "question" && editing.id === null && editing.top;
    const newR = editing && editing.type === "round" && editing.id === null;
    const grid = el("div", { class: "action-grid" }, [
      el("button", { class: "btn action-btn" + (newR ? " on" : ""), text: "➕ Ny runde", onclick: () => newR ? stopEdit() : (shiftOpen = false, startEdit({ type: "round", id: null })) }),
      el("button", { class: "btn action-btn" + (newQ ? " on" : ""), text: "➕ Ny opgave", onclick: () => newQ ? stopEdit() : (shiftOpen = false, startEdit({ type: "question", id: null, round_id: lastRound, top: true })) }),
      el("button", { class: "btn action-btn" + (shiftOpen ? " on" : ""), text: "⏩ Skub tidsplan", onclick: () => { shiftOpen = !shiftOpen; if (shiftOpen && (newQ || newR)) editing = null; render(true); } }),
      el("a", { class: "btn action-btn", href: location.origin + "/index.html?test=1", target: "_blank", rel: "noopener", text: "🧪 Åbn som spiller" })
    ]);
    main.appendChild(grid);
    if (newR) main.appendChild(el("div", { class: "card" }, [roundForm({})]));
    if (newQ) main.appendChild(questionForm(editing.copyFrom ? copyOf(editing.copyFrom) : { round_id: editing.round_id, kind: editing.kind }));
    if (shiftOpen) main.appendChild(shiftCard());

    // Runder med opgaver
    for (const r of D.rounds) {
      const qs = D.questions.filter((q) => q.round_id === r.id);
      const card = el("div", { class: "card" });
      if (editing && editing.type === "round" && editing.id === r.id) card.appendChild(roundForm(r));
      else card.appendChild(el("div", { class: "row" }, [
        el("h3", { class: "grow", text: "🎯 " + r.title }),
        el("button", { class: "btn small ghost", text: "Ret runde", onclick: () => startEdit({ type: "round", id: r.id }) })
      ]));
      if (r.intro && !(editing && editing.type === "round" && editing.id === r.id)) card.appendChild(el("p", { class: "sub", text: r.intro }));

      // Åbne først, så kommende (næste øverst), afsluttede nederst og sammenfoldet (nyeste øverst)
      const done = (q) => closedEff(q) && q.vote_state !== "open"
        && !(q.vote_enabled && !q.vote_state && q.vote_close_at && isFuture(q.vote_close_at))
        && !(q.target_player_id && !q.mission_result);
      // Secret Missions står altid samlet og foldet ud, så masteren kan se og vurdere dem alle
      const missionQs = qs.filter((q) => q.target_player_id);
      const plainQs = qs.filter((q) => !q.target_player_id);
      const openQs = plainQs.filter((q) => relEff(q) && !done(q));
      const nextQs = plainQs.filter((q) => !relEff(q));
      const doneQs = plainQs.filter((q) => relEff(q) && done(q)).reverse();
      const put = (q) => {
        if (editing && editing.type === "question" && editing.id === q.id) card.appendChild(questionForm(q));
        else card.appendChild(questionItem(q));
      };
      if (missionQs.length) { card.appendChild(el("p", { class: "list-head", text: "🕵️ Secret Missions (" + missionQs.length + ")" })); missionQs.forEach(put); }
      if (openQs.length) { card.appendChild(el("p", { class: "list-head", text: "🟢 Åbne nu" })); openQs.forEach(put); }
      if (nextQs.length) { card.appendChild(el("p", { class: "list-head", text: "⏳ Kommende" })); nextQs.forEach(put); }
      if (doneQs.length) {
        card.appendChild(el("p", { class: "list-head", text: "✔️ Afsluttede" }));
        for (const q of doneQs) {
          const isEditing = editing && editing.type === "question" && editing.id === q.id;
          if (isEditing || expandedDone.has(q.id)) {
            card.appendChild(el("button", { class: "done-row open", onclick: () => { expandedDone.delete(q.id); if (isEditing) editing = null; render(true); } }, [
              el("span", { class: "done-title", text: doneTitle(q) }), el("span", { class: "done-chev", text: "▲" })]));
            put(q);
          } else {
            card.appendChild(el("button", { class: "done-row", onclick: () => { expandedDone.add(q.id); render(true); } }, [
              el("span", { class: "done-title", text: doneTitle(q) }),
              el("span", { class: "done-sum", text: doneSummary(q) }),
              el("span", { class: "done-chev", text: "▼" })]));
          }
        }
      }
      if (editing && editing.type === "question" && editing.id === null && !editing.top && editing.round_id === r.id) {
        card.appendChild(questionForm(editing.copyFrom ? copyOf(editing.copyFrom) : { round_id: r.id, kind: editing.kind }));
      } else {
        const hidden = qs.filter((q) => !relEff(q) && !isFuture(q.release_at));
        card.appendChild(el("div", { class: "row" }, [
          el("button", { class: "btn small ghost", text: "+ Opgave i denne runde", onclick: () => startEdit({ type: "question", id: null, round_id: r.id }) }),
          hidden.length > 1 ? el("button", { class: "btn small secondary", text: "Frigiv alle skjulte nu", onclick: async () => {
            for (const q of hidden) await rpc("admin_set_question", { p_id: q.id, p_released: true, p_closed: false });
            toast("Frigivet"); load(true);
          } }) : null
        ]));
      }
      main.appendChild(card);
    }


    // Program
    const prog = el("div", { class: "card" }, [el("h3", { text: "🗺️ Program lørdag d. 12. december" }),
      el("p", { class: "sub", text: "Spillerne ser kun de punkter, der er vist. Resten afslører du undervejs, eller du sætter et tidspunkt." })]);
    for (const s of D.stops) {
      if (editing && editing.type === "stop" && editing.id === s.id) { prog.appendChild(stopForm(s)); continue; }
      const shown = relEff(s);
      prog.appendChild(el("div", { class: "item stop-item" }, [
        el("div", { class: "stop-head" }, [el("span", { class: "stop-time", text: s.time_label }), el("b", { class: "stop-title", text: s.title })]),
        s.teaser ? el("div", { class: "sub stop-teaser", text: s.teaser }) : null,
        s.address ? el("a", { class: "map-link", href: HH.mapsUrl(s.address), target: "_blank", rel: "noopener", text: "📍 " + s.address }) : null,
        el("div", { class: "stop-actions" }, [
          statusPill(s, false),
          el("span", { class: "grow" }),
          el("button", { class: "btn small switch " + (shown ? "ghost" : ""), text: shown ? "Skjul" : "Vis nu",
            onclick: () => act("admin_set_stop", { p_id: s.id, p_released: !shown }, shown ? "Skjult" : "Afsløret: " + s.title) }),
          el("button", { class: "btn small ghost", text: "Ret", onclick: () => startEdit({ type: "stop", id: s.id }) })
        ])
      ]));
    }
    if (editing && editing.type === "stop" && editing.id === null) prog.appendChild(stopForm({}));
    else prog.appendChild(el("button", { class: "btn small ghost", text: "+ Programpunkt", onclick: () => startEdit({ type: "stop", id: null }) }));
    main.appendChild(prog);
  }

  // Secret Mission: masteren registrerer selv, om den er fuldført
  function missionControls(q) {
    const who = firstName(q.target_player_id);
    const box = el("div", { class: "mission-admin" });
    if (q.mission_result) {
      const pt = D.points.find((x) => x.question_id === q.id && x.player_id === q.target_player_id);
      box.appendChild(el("div", { class: "row" }, [
        el("b", { class: "grow", text: (q.mission_result === "done" ? "✅ " + who + " har fuldført missionen" : "❌ " + who + " fuldførte ikke missionen") + (pt ? " · " + (pt.amount > 0 ? "+" : "") + pt.amount + "p" : " · 0p") }),
        el("button", { class: "btn small ghost", text: "Fortryd", onclick: () => act("admin_mission_result", { p_id: q.id, p_result: null, p_points: 0 }, "Fortrudt – missionen er åben igen") })
      ]));
      return box;
    }
    const pts = el("input", { type: "number", step: 1, value: q.points || 2, style: "width:70px" });
    const fail = el("input", { type: "number", step: 1, value: q.pts_missing || 0, style: "width:70px" });
    box.appendChild(el("p", { class: "sub", text: "Når " + who + " har klaret (eller droppet) missionen, registrerer du det her. Pointene kommer med næste gang stillingen offentliggøres og står som \"🕵️ Secret Mission · Fuldført\"." }));
    box.appendChild(el("div", { class: "row mission-row" }, [
      el("button", { class: "btn small", text: "✅ Fuldført", onclick: () => act("admin_mission_result", { p_id: q.id, p_result: "done", p_points: Number(pts.value) || 0 }, "✅ Registreret: " + who + " fuldførte missionen") }),
      pts, el("span", { class: "sub", text: "point" })
    ]));
    box.appendChild(el("div", { class: "row mission-row" }, [
      el("button", { class: "btn small ghost", text: "❌ Ikke fuldført", onclick: () => act("admin_mission_result", { p_id: q.id, p_result: "failed", p_points: Number(fail.value) || 0 }, "Registreret: ikke fuldført") }),
      fail, el("span", { class: "sub", text: "point (fx −1)" })
    ]));
    return box;
  }

  function firstName(id) { return ((D.players.find((p) => p.id === id) || {}).name || "?").split(" ")[0]; }

  // Skub alt planlagt efter et tidspunkt
  let shiftOpen = false;
  function shiftCard() {
    const card = el("div", { class: "card shift-card" });
    if (!shiftOpen) {
      card.appendChild(el("button", { class: "btn wide secondary", text: "⏩ Skub tidsplanen", onclick: () => { shiftOpen = true; render(true); } }));
      return card;
    }
    const now = new Date(Math.ceil(Date.now() / 300000) * 300000);
    const from = dtInput(now.toISOString());
    const mins = el("input", { type: "number", step: 5, value: 15 });
    const isEventDay = new Date().toDateString() === new Date(2026, 11, 12).toDateString();
    const labels = el("input", { type: "checkbox", checked: isEventDay });
    const preview = el("p", { class: "sub" });
    const count = () => {
      const f = Date.parse(fromLocalInput(from.value) || "") || 0;
      const t = Math.max(f, Date.now());
      const after = (x) => x && parseTs(x) >= t;
      const n = D.questions.filter((q) => after(q.release_at) || after(q.close_at) || after(q.vote_close_at)).length
        + D.stops.filter((s) => !s.released && after(s.release_at)).length
        + D.messages.filter((m) => !m.pushed && after(m.release_at)).length
        + (D.score_schedule || []).filter((z) => !z.done && after(z.at)).length;
      preview.textContent = n ? (n === 1 ? "1 planlagt ting" : n + " planlagte ting") + " ligger efter tidspunktet og bliver skubbet." : "Der er intet planlagt efter tidspunktet.";
      return n;
    };
    from.addEventListener("change", count); count();
    card.appendChild(el("h3", { text: "⏩ Skub tidsplanen" }));
    card.appendChild(el("p", { class: "sub", text: "Alt planlagt fra tidspunktet og frem flyttes: opgaver (start, slut og afstemning), programpunkter, beskeder og opdateringer af stillingen. Det, der allerede er sket, røres ikke." }));
    card.appendChild(el("div", { class: "form" }, [
      dtField("Fra og med", from, ""),
      field("Antal minutter (minus = tidligere)", mins),
      el("label", { class: "chk" }, [labels, " Ret også klokkeslættene i programmet (fx 14:00 → 14:15)"]),
      preview,
      el("div", { class: "row form-actions" }, [
        el("button", { class: "btn", text: "Skub", onclick: async () => {
          const m = Math.round(Number(mins.value) || 0);
          const f = fromLocalInput(from.value);
          if (!m || !f) return toast("Udfyld tidspunkt og minutter", "bad");
          if (!confirm("Skub alt efter " + fmtWhen(f) + " " + (m > 0 ? m + " minutter senere" : -m + " minutter tidligere") + "?")) return;
          try {
            const r = await rpc("admin_shift_schedule", { p_from: f, p_minutes: m, p_labels: labels.checked });
            const parts = [];
            if (r.questions) parts.push(r.questions + " opgaver");
            if (r.stops || r.labels) parts.push(Math.max(r.stops, r.labels) + " programpunkter");
            if (r.messages) parts.push(r.messages + " beskeder");
            if (r.scores) parts.push(r.scores + " stillingsopdateringer");
            toast(parts.length ? "Skubbet: " + parts.join(", ") : "Intet at skubbe");
            shiftOpen = false; load(true);
          } catch (e) { /* toast vist */ }
        } }),
        el("button", { class: "btn ghost", text: "Annullér", onclick: () => { shiftOpen = false; render(true); } })
      ])
    ]));
    return card;
  }

  function startEdit(e) { editing = e; editingMsg = null; render(true); }
  function stopEdit() { editing = null; render(true); }

  function copyOf(q) {
    return Object.assign({}, q, { id: null, release_at: plusDay(q.release_at), close_at: plusDay(q.close_at), sort: (q.sort || 0) + 1 });
  }

  function questionItem(q) {
    const ans = D.answers.filter((a) => a.question_id === q.id);
    const wrap = el("div", { class: "item qbox", style: "flex-direction:column;align-items:stretch" });
    wrap.appendChild(el("div", { class: "row qhead" }, [
      el("div", { class: "grow" }, [
        q.target_player_id ? el("div", { class: "secret-tag", text: "🕵️ Secret Mission · kun " + firstName(q.target_player_id) + (q.secret_reveal ? " · vises for alle bagefter" : "") }) : null,
        q.title ? el("b", { class: "q-title", text: q.title }) : null,
        el(q.title ? "div" : "b", { class: q.title ? "meta" : "", text: (KIND_LABEL[q.kind] || q.kind) + (q.kind === "info" || q.kind === "poll" ? "" : " · " + q.points + "p") + (q.kind !== "info" ? ruleText(q) : "") + (q.pts_vote_winner ? " · 🏆 vinder +" + q.pts_vote_winner + "p" : "") + (q.auto_publish ? " · stilling auto" : "") + (q.time_limit ? " · ⏱️ " + q.time_limit + " sek" : "") }),
        el("div", { class: "sub", text: q.prompt.length > 110 ? q.prompt.slice(0, 110) + "…" : q.prompt })
      ]),
      statusPill(q, true)
    ]));
    const btns = el("div", { class: "row" });
    const open = relEff(q);
    if (!open) btns.appendChild(el("button", { class: "btn small", text: "Frigiv nu", onclick: () => act("admin_set_question", { p_id: q.id, p_released: true, p_closed: false }, "Frigivet 🎯") }));
    else btns.appendChild(el("button", { class: "btn small ghost", text: "Skjul", onclick: () => act("admin_set_question", { p_id: q.id, p_released: false, p_closed: false }, "Skjult") }));
    if (open && q.kind !== "info") {
      btns.appendChild(closedEff(q)
        ? el("button", { class: "btn small ghost", text: "Genåbn", onclick: () => act("admin_set_question", { p_id: q.id, p_released: true, p_closed: false }, "Genåbnet") })
        : el("button", { class: "btn small secondary", text: "Luk nu", onclick: () => act("admin_set_question", { p_id: q.id, p_released: true, p_closed: true }, "Lukket – svarene vises nu") }));
    }
    {
      btns.appendChild(el("button", { class: "btn small ghost", text: (openAnswers.has(q.id) ? "▾ " : "▸ ") + (q.kind === "info" ? "point" : ans.length + " svar · point"), onclick: () => {
        openAnswers.has(q.id) ? openAnswers.delete(q.id) : openAnswers.add(q.id); render(true);
      } }));
    }
    btns.appendChild(el("button", { class: "btn small ghost", text: "Ret", onclick: () => startEdit({ type: "question", id: q.id }) }));
    if (q.kind !== "info") btns.appendChild(el("button", { class: "btn small ghost", text: "👁️ Se som spiller", onclick: () => openPreview(q.id) }));
    wrap.appendChild(btns);

    if (q.kind === "poll" && ans.length) {
      const opts = Array.isArray(q.options) ? q.options : [];
      const counts = opts.map((o, i) => ({ o, n: ans.filter((a) => a.answer === String(i)).length })).sort((a, b) => b.n - a.n);
      const box = el("div", { class: "vote-admin" }, [el("p", { class: "sub", text: "🗳️ " + ans.length + " af " + D.players.filter((p) => p.joined_at).length + " har stemt" + (closedEff(q) ? " · resultatet vises for alle" : " · spillerne ser resultatet, når du lukker") })]);
      for (const c of counts.filter((c) => c.n)) box.appendChild(el("div", { class: "row small" }, [el("b", { class: "grow", text: c.o }), el("span", { text: c.n + (c.n === 1 ? " stemme" : " stemmer") })]));
      wrap.appendChild(box);
    }

    if (q.target_player_id) wrap.appendChild(missionControls(q));
    if (q.vote_enabled && relEff(q)) wrap.appendChild(voteControls(q, ans));
    if (q.time_limit && relEff(q) && !closedEff(q)) {
      const st = (D.starts || []).filter((s) => s.question_id === q.id).length;
      wrap.appendChild(el("p", { class: "sub", text: "⏱️ " + st + " af " + D.players.length + " har startet timeren · " + ans.length + " har svaret" }));
    }
    if (q.kind === "quiz" && closedEff(q) && q.correct !== null) {
      wrap.appendChild(el("p", { class: "sub", text: q.graded ? "✅ Point for rigtige svar er givet." : "⏳ Point for rigtige svar gives automatisk inden for et minut." }));
    }
    if (openAnswers.has(q.id)) {
      // Dem der har svaret står først, i den rækkefølge de svarede; derefter resten
      const done = [...ans].sort((x, y) => (parseTs(x.created_at) || 0) - (parseTs(y.created_at) || 0));
      done.forEach((a, i) => { if (D.players.some((p) => p.id === a.player_id)) wrap.appendChild(playerRow(q, a.player_id, a, i + 1)); });
      for (const p of D.players) if (!ans.some((a) => a.player_id === p.id)) wrap.appendChild(playerRow(q, p.id, null));
    }
    return wrap;
  }

  function voteControls(q, ans) {
    const votes = (D.votes || []).filter((v) => v.question_id === q.id);
    const box = el("div", { class: "vote-admin" });
    const tally = new Map();
    for (const v of votes) tally.set(v.target_id, (tally.get(v.target_id) || 0) + 1);
    const joined = D.players.filter((p) => p.joined_at).length;
    if (!q.vote_state) {
      box.appendChild(el("p", { class: "sub", text: "🗳️ Afstemning: " + ans.length + " bidrag indtil videre. " + (q.vote_close_at ? "Åbner automatisk, når opgaven lukker" + (q.close_at ? " (" + fmtWhen(q.close_at) + ")" : "") + ", og lukker " + fmtWhen(q.vote_close_at) + ". Du kan også åbne den nu." : "Åbn afstemningen, når alle har svaret – det lukker samtidig for nye bidrag.") + (q.allow_self_vote ? "" : " Man kan ikke stemme på sig selv.") }));
      box.appendChild(el("button", { class: "btn small", text: "🗳️ Åbn afstemning", onclick: () => {
        if (confirm("Åbn afstemningen? Opgaven lukkes for nye bidrag, og alle får besked.")) act("admin_set_vote", { p_id: q.id, p_state: "open" }, "Afstemningen er åben 🗳️");
      } }));
      return box;
    }
    box.appendChild(el("p", { class: "sub", text: (q.vote_state === "open" ? "🗳️ Afstemning åben · " : "🏆 Afstemning slut · ") + votes.length + " af " + joined + " har stemt" + (q.vote_state === "open" && q.vote_close_at ? " · lukker automatisk " + fmtWhen(q.vote_close_at) : "") }));
    const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    for (const [pid, n] of sorted) box.appendChild(el("div", { class: "row small" }, [el("b", { class: "grow", text: first(pid) }), el("span", { text: n + (n === 1 ? " stemme" : " stemmer") })]));
    if (votes.length) box.appendChild(el("details", {}, [el("summary", { class: "sub", text: "Hvem stemte på hvem" }),
      el("div", {}, votes.map((v) => el("div", { class: "row small" }, [el("span", { class: "grow", text: first(v.voter_id) + " → " + first(v.target_id) })])))]));
    const row = el("div", { class: "row" });
    if (q.vote_state === "open") row.appendChild(el("button", { class: "btn small secondary", text: "Luk afstemning og vis resultat", onclick: () => act("admin_set_vote", { p_id: q.id, p_state: "closed" }, "Resultatet vises nu 🏆") }));
    else row.appendChild(el("button", { class: "btn small ghost", text: "Genåbn afstemning", onclick: () => act("admin_set_vote", { p_id: q.id, p_state: "open" }, "Afstemningen er åben igen") }));
    box.appendChild(row);
    return box;
  }

  function ruleText(q) {
    const sg = (n) => (n > 0 ? "+" : "") + n;
    const r = [];
    if (q.pts_wrong) r.push("forkert " + sg(q.pts_wrong));
    if (q.pts_fastest) r.push("hurtigste " + sg(q.pts_fastest));
    if (q.pts_slowest) r.push("langsomste " + sg(q.pts_slowest));
    if (q.pts_missing) r.push((q.kind === "quiz" ? "intet svar " : "intet bidrag ") + sg(q.pts_missing));
    return r.length ? " (" + r.join(", ") + ")" : "";
  }
  // Forhåndsvisning i et vindue oven på admin (samme app, så login og data følger med)
  function openPreview(id) {
    const close = () => { ov.remove(); document.body.classList.remove("no-scroll"); };
    const frame = el("iframe", { class: "preview-frame", title: "Forhåndsvisning" });
    frame.setAttribute("src", "index.html?preview=" + encodeURIComponent(id));
    const ov = el("div", { class: "preview-overlay" }, [
      el("div", { class: "preview-top" }, [el("b", { text: "👁️ Se som spiller" }), el("button", { class: "btn small", text: "Luk", onclick: close })]),
      frame
    ]);
    document.body.classList.add("no-scroll");
    document.body.appendChild(ov);
  }
  function clock(iso) {
    const t = parseTs(iso);
    if (!t || isNaN(t)) return "";
    const d = new Date(t);
    const time = d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).replace(/\./g, ":");
    const today = new Date().toDateString() === d.toDateString();
    return today ? "kl. " + time : d.toLocaleDateString("da-DK", { day: "numeric", month: "short" }) + " kl. " + time;
  }
  function usedTime(q, a) {
    if (!q.time_limit) return null;
    const s = (D.starts || []).find((x) => x.question_id === q.id && x.player_id === a.player_id);
    if (!s) return null;
    const secs = Math.max(0, Math.round((Date.parse(a.created_at) - Date.parse(s.started_at)) / 1000));
    return el("div", { class: "sub", text: "⏱️ svarede efter " + secs + " sek" });
  }

  function playerRow(q, playerId, a, rank) {
    const given = D.points.find((p) => p.player_id === playerId && p.question_id === q.id);
    const cur = given ? given.amount : 0;
    const st = (D.starts || []).find((x) => x.question_id === q.id && x.player_id === playerId);
    let shown;
    if (a) {
      shown = a.answer || "";
      if (q.kind === "quiz") {
        const opts = Array.isArray(q.options) ? q.options : [];
        const idx = Number(a.answer);
        shown = (opts[idx] !== undefined ? opts[idx] : a.answer) + (q.correct === null ? "" : q.correct === idx ? " ✅" : " ❌");
      }
      if (q.kind === "photo") shown = (isVideoUrl(a.photo_url) ? "🎬 Video" : "📸 Billede") + (a.answer ? " · 💬 " + a.answer : "");
    } else if (st) {
      const over = q.time_limit && Date.now() > Date.parse(st.started_at) + q.time_limit * 1000;
      shown = over ? "Startede, men nåede ikke at svare" : "I gang lige nu…";
    } else shown = q.kind === "info" ? "" : "Intet svar";

    const setTo = (n) => act("admin_award", {
      p_player: playerId, p_amount: n,
      p_reason: (q.title || ((KIND_LABEL[q.kind] || "") + ": " + q.prompt.slice(0, 60))), p_question: q.id
    }, first(playerId) + ": " + (n > 0 ? "+" : "") + n + " point");

    return el("div", { class: "ans" + (a || q.kind === "info" ? "" : " noans") }, [
      a && a.photo_url ? (isVideoUrl(a.photo_url) ? answerMedia(a.photo_url, "ans-video", true) : el("a", { href: a.photo_url, target: "_blank", rel: "noopener" }, [el("img", { src: a.photo_url, alt: "" })])) : null,
      el("div", { class: "grow" }, [
        el("b", { text: (rank ? rank + ". " : "") + first(playerId) }),
        el("div", { class: a ? "" : "sub", text: shown }),
        a && a.created_at ? el("div", { class: "sub", text: "🕒 Afleveret " + clock(a.created_at) }) : null,
        a && a.photo_url && q.kind === "photo" && !isVideoUrl(a.photo_url) ? el("div", { class: "sub" + (a.taken_at ? "" : " warn"), text: a.taken_at ? "📷 Taget " + clock(a.taken_at) : "📷 Ingen dato i billedet" }) : null,
        a ? usedTime(q, a) : null,
        st && !a && q.time_limit ? el("button", { class: "link dark", text: "Giv ny chance", onclick: () => { if (confirm("Nulstil timeren for " + first(playerId) + "?")) act("admin_reset_start", { p_question: q.id, p_player: playerId }, "Nulstillet"); } }) : null
      ]),
      el("div", { class: "stepper" }, [
        el("button", { class: "btn small ghost", text: "−", "aria-label": "Træk et point fra", onclick: () => setTo(cur - 1) }),
        el("span", { class: "val" + (cur > 0 ? " pos" : cur < 0 ? " neg" : ""), text: (cur > 0 ? "+" : "") + cur }),
        el("button", { class: "btn small", text: "+", "aria-label": "Giv et point", onclick: () => setTo(cur + 1) })
      ])
    ]);
  }

  // ---------- Formularer (vises direkte i Styring) ----------
  function field(label, input, hint) {
    return el("div", { class: "form" }, [el("label", { text: label }), input, hint ? el("div", { class: "sub", text: hint }) : null]);
  }
  function nextSort(list) { return list.reduce((m, x) => Math.max(m, x.sort || 0), 0) + 1; }
  function dtInput(iso) {
    const i = el("input", { type: "datetime-local", value: toLocalInput(iso) });
    return i;
  }
  function dtField(label, input, hint) {
    return field(label, el("div", { class: "row" }, [el("div", { class: "grow" }, [input]),
      el("button", { class: "btn small ghost", text: "Ryd", onclick: () => { input.value = ""; } })]), hint);
  }
  function formButtons(onSave, onDelete) {
    return el("div", { class: "row form-actions" }, [
      el("button", { class: "btn", text: "Gem", onclick: onSave }),
      el("button", { class: "btn ghost", text: "Annullér", onclick: stopEdit }),
      onDelete ? el("button", { class: "btn ghost", text: "Slet", onclick: onDelete }) : null
    ]);
  }

  function stopForm(s) {
    const time = el("input", { type: "text", value: s.time_label || "", placeholder: "fx 14:15" });
    const title = el("input", { type: "text", value: s.title || "", placeholder: "Det, der afsløres" });
    const teaser = el("textarea", { rows: 2, placeholder: "Kort tekst under titlen" });
    teaser.value = s.teaser || "";
    const addr = el("input", { type: "text", value: s.address || "", placeholder: "fx Slotskroen, Odense" });
    const sort = el("input", { type: "number", value: s.sort != null ? s.sort : nextSort(D.stops) });
    const rel = dtInput(s.release_at);
    return el("div", { class: "card form editbox" }, [
      el("h3", { text: s.id ? "Ret programpunkt" : "Nyt programpunkt" }),
      field("Tidspunkt (tekst)", time), field("Titel", title), field("Tekst", teaser),
      field("📍 Adresse (valgfrit)", addr, "Spillerne får en knap, der åbner stedet i Google Maps, når punktet er vist."),
      dtField("Vis automatisk", rel, "Tomt = du viser det selv med knappen."),
      field("Rækkefølge", sort),
      formButtons(async () => {
        if (!title.value.trim()) return toast("Skriv en titel");
        try {
          await rpc("admin_save_stop", { p_id: s.id || null, p_sort: Number(sort.value) || 0, p_time: time.value.trim(),
            p_title: title.value.trim(), p_teaser: teaser.value.trim(), p_release_at: fromLocalInput(rel.value), p_address: addr.value.trim() });
          toast("Gemt"); editing = null; load(true);
        } catch (e) { /* */ }
      }, s.id ? async () => {
        if (!confirm("Slet programpunktet?")) return;
        try { await rpc("admin_delete_stop", { p_id: s.id }); editing = null; toast("Slettet"); load(true); } catch (e) { /* */ }
      } : null)
    ]);
  }

  function roundForm(r) {
    const title = el("input", { type: "text", value: r.title || "", placeholder: "fx Nedtællingen – dagens spørgsmål" });
    const intro = el("textarea", { rows: 2, placeholder: "Kort intro til runden" });
    intro.value = r.intro || "";
    const sort = el("input", { type: "number", value: r.sort != null ? r.sort : nextSort(D.rounds) });
    return el("div", { class: "form editbox" }, [
      el("h3", { text: r.id ? "Ret runde" : "Ny runde" }),
      field("Titel", title), field("Intro", intro), field("Rækkefølge", sort),
      el("div", { class: "sub", text: "Runden bliver synlig for spillerne, så snart en af dens opgaver frigives." }),
      formButtons(async () => {
        if (!title.value.trim()) return toast("Skriv en titel");
        try {
          await rpc("admin_save_round", { p_id: r.id || null, p_sort: Number(sort.value) || 0, p_title: title.value.trim(), p_intro: intro.value.trim() });
          toast("Gemt"); editing = null; load(true);
        } catch (e) { /* */ }
      }, r.id ? async () => {
        if (!confirm("Slet runden OG alle dens opgaver og svar?")) return;
        try { await rpc("admin_delete_round", { p_id: r.id }); editing = null; toast("Slettet"); load(true); } catch (e) { /* */ }
      } : null)
    ]);
  }

  function mediaPicker(url, type) {
    const mediaUrl = el("input", { type: "text", value: url || "", placeholder: "Link (eller upload herunder)" });
    const mediaType = el("select", {}, [
      el("option", { value: "", text: "Ingen" }), el("option", { value: "image", text: "Billede" }),
      el("option", { value: "video", text: "Video" }), el("option", { value: "audio", text: "Lyd" })
    ]);
    mediaType.value = type || "";
    const file = el("input", { type: "file", accept: "image/*,video/*,audio/*", class: "file" });
    const upLabel = el("label", { class: "btn small secondary" }, ["⬆️ Upload billede/video/lyd", file]);
    const preview = el("div");
    const refresh = () => { clear(preview); if (mediaType.value) { const m = media(mediaUrl.value, mediaType.value); if (m) preview.appendChild(m); } };
    mediaUrl.addEventListener("change", () => { if (mediaUrl.value && !mediaType.value) mediaType.value = "image"; refresh(); });
    mediaType.addEventListener("change", refresh);
    file.addEventListener("change", async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      if (f.size > 45 * 1024 * 1024) return toast("Filen er for stor (max ca. 45 MB)", "bad");
      upLabel.classList.add("loading-btn");
      upLabel.firstChild.textContent = "Uploader…";
      try {
        mediaUrl.value = await uploadFile("media", f, "media");
        mediaType.value = f.type.startsWith("audio") ? "audio" : f.type.startsWith("video") ? "video" : "image";
        refresh();
        toast("Uploadet");
      } catch (e) { console.error(e); toast("Upload fejlede", "bad"); }
      upLabel.classList.remove("loading-btn");
      upLabel.firstChild.textContent = "⬆️ Upload billede/video/lyd";
    });
    refresh();
    const box = el("div", { class: "form" }, [
      el("div", { class: "row" }, [upLabel, el("button", { class: "btn small ghost", text: "Fjern", onclick: () => { mediaUrl.value = ""; mediaType.value = ""; refresh(); } })]),
      preview
    ]);
    return { box, get url() { return mediaType.value ? mediaUrl.value.trim() : ""; }, get type() { return mediaType.value; } };
  }

  const KINDS = [
    { k: "quiz", icon: "❓", name: "Quizspørgsmål", desc: "Svarmuligheder med ét rigtigt svar. Point gives automatisk." },
    { k: "poll", icon: "🗳️", name: "Afstemning", desc: "Alle stemmer, fx på et navn. Resultatet vises, når du lukker." },
    { k: "text", icon: "✍️", name: "Fritekst", desc: "Spillerne skriver et svar. Du giver point." },
    { k: "photo", icon: "📸", name: "Fotoopgave", desc: "Spillerne uploader et billede. Evt. afstemning bagefter." },
    { k: "info", icon: "ℹ️", name: "Kun besked / info", desc: "Tekst, billede eller video uden svar." }
  ];

  function kindPicker(q) {
    return el("div", { class: "card form editbox" }, [
      el("h3", { text: "Hvad vil du lave?" }),
      el("div", { class: "kind-grid" }, KINDS.map((k) => el("button", { class: "kind-tile", onclick: () => { editing = Object.assign({}, editing, { kind: k.k }); render(true); } }, [
        el("span", { class: "kind-icon", text: k.icon }),
        el("b", { text: k.name }),
        el("span", { class: "sub", text: k.desc })
      ]))),
      el("button", { class: "btn ghost", text: "Annullér", onclick: stopEdit })
    ]);
  }

  function questionForm(q) {
    const kindVal = q.kind || (editing && editing.kind);
    if (!kindVal) return kindPicker(q);
    const K = KINDS.find((k) => k.k === kindVal) || KINDS[0];
    const isNew = !q.id;

    // Runde (vises kun, hvis der er flere)
    const round = el("select", {}, D.rounds.map((r) => el("option", { value: r.id, text: r.title })));
    if (D.rounds.length) round.value = String(q.round_id || D.rounds[D.rounds.length - 1].id);

    const title = el("input", { type: "text", maxlength: 120, value: q.title || "", placeholder: kindVal === "photo" ? "Fx: Familieselfie-dyst 🎄" : "Fx: Dagens udfordring – 1. december" });
    const prompt = el("textarea", { rows: 3, placeholder: kindVal === "photo" ? "Fx: Tag en selfie med din familie 🎄" : kindVal === "info" ? "Det, spillerne skal se" : kindVal === "poll" ? "Fx: Hvem er mest julet?" : "Skriv spørgsmålet" });
    prompt.value = q.prompt || "";

    // Svarmuligheder (quiz og afstemning)
    let opts = (Array.isArray(q.options) && q.options.length ? q.options : (kindVal === "quiz" ? ["", ""] : [])).map((t, i) => ({ t, ok: q.correct === i }));
    const optsBox = el("div", { class: "opts-edit" });
    const drawOpts = () => {
      clear(optsBox);
      opts.forEach((o, i) => {
        const inp = el("input", { type: "text", value: o.t, placeholder: "Svarmulighed " + (i + 1) });
        inp.addEventListener("input", () => { o.t = inp.value; });
        const row = el("div", { class: "opt-row" + (o.ok ? " ok" : "") }, [
          kindVal === "quiz" ? el("button", { class: "opt-ok", title: "Markér som rigtigt svar", text: o.ok ? "✅" : "○", onclick: () => { opts.forEach((x, j) => { x.ok = j === i; }); drawOpts(); } }) : null,
          el("div", { class: "grow" }, [inp]),
          el("button", { class: "btn small ghost", text: "✕", title: "Fjern", onclick: () => { opts.splice(i, 1); drawOpts(); } })
        ]);
        optsBox.appendChild(row);
      });
      optsBox.appendChild(el("div", { class: "row" }, [
        el("button", { class: "btn small ghost", text: "+ Tilføj svarmulighed", onclick: () => { opts.push({ t: "", ok: false }); drawOpts(); } }),
        kindVal === "poll" ? el("button", { class: "btn small secondary", text: "👥 Brug spillernes navne", onclick: () => { opts = D.players.map((p) => ({ t: p.name, ok: false })); drawOpts(); } }) : null
      ]));
      if (kindVal === "quiz") optsBox.appendChild(el("div", { class: "sub", text: "Tryk på ○ ud for det rigtige svar. De, der svarer rigtigt, får automatisk point, når spørgsmålet lukker." }));
    };
    drawOpts();

    const selfOk = el("input", { type: "checkbox", checked: !!q.allow_self_vote });
    const voteOn = el("input", { type: "checkbox", checked: !!q.vote_enabled });
    const voteClose = dtInput(q.vote_close_at);
    const votePts = el("input", { type: "number", step: 1, value: q.pts_vote_winner || 0 });
    const votePtsRow = field("🏆 Point til vinderen af afstemningen", votePts, "Gives automatisk, når afstemningen lukker. Ved uafgjort får alle med flest stemmer pointene. 0 = ingen.");
    const voteCloseRow = dtField("⏹️ Hvornår lukker afstemningen?", voteClose, "Afstemningen åbner af sig selv, når opgaven lukker. Tomt = du åbner og lukker den selv med knapperne.");
    const points = el("input", { type: "number", value: q.points != null ? q.points : (kindVal === "photo" ? 3 : 1), step: 1 });
    const rel = dtInput(q.release_at);
    const clo = dtInput(q.close_at);
    const limit = el("input", { type: "number", min: 3, max: 3600, step: 1, placeholder: "Ingen", value: q.time_limit != null ? q.time_limit : "" });
    const intro = el("textarea", { rows: 3, maxlength: 1000, placeholder: "Fx regler og point: Rigtigt svar giver 1 point – hurtigste rigtige svar (målt fra du trykker Start) giver 2 point." });
    intro.value = q.intro_text || "";
    const introRow = field("📝 Tekst før Start (valgfrit)", intro, "Vises over Start-knappen, før tiden går i gang. Brug den til regler og point, så overskriften kan være kort.");
    const syncIntro = () => { introRow.style.display = Number(limit.value) > 0 ? "" : "none"; };
    limit.addEventListener("input", syncIntro); syncIntro();
    const mp = mediaPicker(q.media_url, q.media_type);
    const hasTimes = !!(q.release_at || q.close_at || q.time_limit || q.vote_close_at);

    const parts = [
      el("div", { class: "row" }, [
        el("h3", { class: "grow", text: K.icon + " " + (isNew ? "Ny " + K.name.toLowerCase() : K.name) }),
        isNew ? el("button", { class: "link dark", text: "Skift type", onclick: () => { editing = Object.assign({}, editing, { kind: null }); q.kind = null; render(true); } }) : null
      ]),
      D.rounds.length > 1 ? field("Runde", round) : null,
      field("Overskrift (valgfri)", title),
      field(kindVal === "photo" ? "Opgave" : kindVal === "info" ? "Tekst" : "Spørgsmål", prompt)
    ];
    const section = (head, kids) => el("div", { class: "fsec form" }, [el("b", { class: "fsec-head", text: head })].concat(kids));
    // Hemmelig mission: kun én spiller ser opgaven
    const target = el("select", {}, [el("option", { value: "", text: "Alle spillere" })].concat(
      D.players.filter((p) => p.joined_at || p.id === q.target_player_id).map((p) => el("option", { value: p.id, text: "🕵️ Secret Mission – kun " + p.name }))));
    target.value = q.target_player_id ? String(q.target_player_id) : "";
    const reveal = el("input", { type: "checkbox", checked: !!q.secret_reveal });
    const revealRow = el("label", { class: "chk" }, [reveal, " Vis missionen for alle, når den lukker"]);
    const secretInfo = el("div", { class: "sub", text: "Kun modtageren kan se opgaven og får en push. De andre ser intet. Tip: Vælg typen Info – så skal spilleren ikke svare, og du registrerer selv \"Fuldført\" på opgaven bagefter." });
    const syncSecret = () => { const on = !!target.value; revealRow.style.display = on ? "" : "none"; secretInfo.style.display = on ? "" : "none"; if (typeof syncVoteSecret === "function") syncVoteSecret(on); };
    let syncVoteSecret = null;
    target.addEventListener("change", syncSecret);
    // 1. Opgaven
    if (kindVal === "quiz" || kindVal === "poll") parts.push(field("Svarmuligheder", optsBox));
    if (kindVal === "poll") parts.push(el("label", { class: "chk" }, [selfOk, " Man må stemme på sig selv"]));
    parts.push(el("details", { open: !!q.media_url }, [el("summary", { text: "🖼️ Billede eller video (valgfrit)" }), mp.box]));
    parts.push(section("🕵️ Hvem får opgaven?", [target, secretInfo, revealRow]));

    // 2. Opgavens start og slut
    // Overblik i almindeligt sprog over, hvad der sker hvornår
    const flow = el("ol", { class: "flow" });
    const timeFields = [el("div", { class: "flow-box" }, [el("b", { text: "📅 Sådan forløber opgaven" }), flow]),
      dtField("▶️ Hvornår vises opgaven for spillerne?", rel, "Tomt = først når du selv trykker Frigiv. Spillerne får en notifikation, når den vises.")];
    if (kindVal !== "info") timeFields.push(dtField("⏹️ Hvornår lukker opgaven?", clo, "Tomt = når du selv trykker Luk. Den lukker altid tidligere, hvis alle har svaret."));
    if (kindVal === "quiz" || kindVal === "text" || kindVal === "poll") { timeFields.push(field("⏱️ Svartid pr. spiller (sekunder)", limit, "Tomt = ingen tidsbegrænsning. Udfyldt = spørgsmålet skjules, til spilleren trykker Start, og så tæller tiden ned.")); timeFields.push(introRow); }
    parts.push(section("⏰ Hvornår sker hvad?", timeFields));

    // 3-4. Afstemning: valg, start og slut
    if (kindVal === "photo" || kindVal === "text") {
      const selfRow = el("label", { class: "chk" }, [selfOk, " Man må stemme på sig selv"]);
      const startInfo = el("div", { class: "sub" });
      const updStart = () => { const c = fromLocalInput(clo.value); startInfo.textContent = "▶️ Start: når opgaven slutter" + (c ? " – " + fmtWhen(c) : " (når du lukker den)"); };
      clo.addEventListener("change", updStart); updStart();
      const voteBox = el("div", { class: "form" }, [selfRow, startInfo, voteCloseRow, votePtsRow]);
      const sync = () => { voteBox.hidden = !voteOn.checked; };
      voteOn.addEventListener("change", sync); sync();
      const voteSec = section("🗳️ Afstemning", [el("label", { class: "chk" }, [voteOn, " Afstemning bagefter – spillerne stemmer på bidragene"]), voteBox]);
      syncVoteSecret = (on) => { voteSec.style.display = on ? "none" : ""; if (on) { voteOn.checked = false; sync(); } };
      parts.push(voteSec);
    }
    syncSecret();

    // Quiz: pointregler
    const numIn = (v) => el("input", { type: "number", step: 1, value: v || 0 });
    const autoPub = el("input", { type: "checkbox", checked: !!q.auto_publish });
    const pWrong = numIn(q.pts_wrong), pFast = numIn(q.pts_fastest), pSlow = numIn(q.pts_slowest), pMiss = numIn(q.pts_missing);
    if (kindVal === "photo" || kindVal === "text" || kindVal === "poll") {
      parts.push(el("div", { class: "rules" }, [
        el("b", { text: "🏅 Point (gives automatisk, når opgaven lukker)" }),
        el("div", { class: "rules-grid" }, [
          field(kindVal === "poll" ? "✅ For at stemme" : "✅ For at aflevere", points),
          field("🙈 Intet bidrag", pMiss),
          field("⚡ Hurtigste – ekstra", pFast),
          field("🐢 Langsomste – ekstra", pSlow)
        ]),
        el("p", { class: "sub", text: "Brug minus for straf, fx −1. 0 = ingenting. Hurtigst/langsomst måles fra opgaven frigives – eller fra Start, hvis der er svartid." + (kindVal === "poll" ? "" : " Point til vinderen af en afstemning sættes under Afstemning.") })
      ]));
    }
    if (kindVal === "quiz") {
      parts.push(el("div", { class: "rules" }, [
        el("b", { text: "🏅 Point (gives automatisk, når quizzen lukker)" }),
        el("div", { class: "rules-grid" }, [
          field("✅ Rigtigt svar", points),
          field("❌ Forkert svar", pWrong),
          field("⚡ Hurtigste rigtige – ekstra", pFast),
          field("🐢 Langsomste svar – ekstra", pSlow),
          field("🙈 Intet svar", pMiss)
        ]),
        el("p", { class: "sub", text: "Brug minus for straf, fx −1. 0 = ingenting. Ekstra-point lægges oven i: den hurtigste med rigtigt svar får begge dele." })
      ]));
    }
    let lockAnsRef = null;
    const updFlow = () => {
      const r = fromLocalInput(rel.value), c = kindVal === "info" ? null : fromLocalInput(clo.value);
      const lim = Number(limit.value) >= 3 ? Math.round(Number(limit.value)) : 0;
      const vote = (kindVal === "photo" || kindVal === "text") && voteOn.checked && !target.value;
      const vc = vote ? fromLocalInput(voteClose.value) : null;
      const anyPts = kindVal !== "info" && [points, pWrong, pFast, pSlow, pMiss].some((i) => Number(i.value));
      const steps = [];
      steps.push((r ? "<b>" + fmtWhen(r) + "</b>" : "<b>Når du trykker Frigiv</b>") + " – opgaven vises" + (target.value ? " for modtageren (push kun til ham)" : ", og spillerne får en notifikation"));
      if (lim) steps.push("Hver spiller har <b>" + lim + " sek.</b> fra det øjeblik, de trykker Start");
      const oneShot = kindVal === "quiz" || (lockAnsRef && lockAnsRef.checked);
      if (kindVal !== "info") steps.push(oneShot ? "🔒 Ét forsøg – svaret låses, når spilleren sender det" : "✏️ Spillerne kan rette deres svar frem til lukketid");
      if (kindVal !== "info") steps.push((c ? "<b>" + fmtWhen(c) + "</b>" : "<b>Når du trykker Luk</b>") + " – opgaven lukker" + (oneShot ? " (eller før, hvis alle har svaret)" : "") + (anyPts ? ", og pointene gives automatisk" : ""));
      if (vote) {
        steps.push("Lige efter – afstemningen åbner" + (vc ? " af sig selv" : " (når du trykker Åbn)"));
        steps.push((vc ? "<b>" + fmtWhen(vc) + "</b>" : "<b>Når du trykker Luk afstemning</b>") + " – afstemningen lukker" + (Number(votePts.value) ? ", og vinderen får " + Number(votePts.value) + " point" : ""));
      }
      if (kindVal !== "info" && autoPub.checked) steps.push("Til sidst – stillingen opdateres for spillerne af sig selv");
      else if (anyPts || (vote && Number(votePts.value))) steps.push("Pointene vises først for spillerne, når du opdaterer stillingen");
      flow.innerHTML = "";
      for (const t of steps) { const li = document.createElement("li"); li.innerHTML = t; flow.appendChild(li); }
    };
    for (const i of [rel, clo, limit, voteOn, voteClose, votePts, target, autoPub, points, pWrong, pFast, pSlow, pMiss]) {
      i.addEventListener("input", updFlow); i.addEventListener("change", updFlow);
    }
    updFlow();
    const lockAns = el("input", { type: "checkbox", checked: kindVal === "quiz" || !!q.lock_answer, disabled: kindVal === "quiz" });
    if (kindVal !== "info") parts.push(el("div", { class: "rules" }, [
      el("b", { text: "✏️ Må spillerne rette deres svar?" }),
      el("label", { class: "chk" }, [lockAns, kindVal === "quiz" ? " Quiz: svaret låses altid, når man trykker (ét forsøg)" : " Svaret låses, når spilleren sender det (ét forsøg)"]),
      el("p", { class: "sub", text: "Låst: opgaven lukker også, så snart alle har svaret. Ikke låst: spillerne kan rette frem til lukketid, og opgaven lukker først på tidspunktet. Spillerne får reglen at vide i opgaven." })
    ]));
    lockAnsRef = lockAns;
    lockAns.addEventListener("change", () => updFlow());
    updFlow();
    const showRules = el("input", { type: "checkbox", checked: q.show_rules !== false });
    if (kindVal !== "info") parts.push(el("label", { class: "chk" }, [showRules,
      " Vis pointreglerne automatisk for spillerne (under opgaveteksten – og før Start ved opgaver på tid). Point på 0 vises ikke."]));

    const save = async () => {
      if (!prompt.value.trim()) return toast("Skriv en tekst");
      const lines = opts.map((o) => o.t.trim());
      const clean = lines.filter(Boolean);
      if ((kindVal === "quiz" || kindVal === "poll") && clean.length < 2) return toast("Der skal være mindst 2 svarmuligheder");
      let correct = null;
      if (kindVal === "quiz") {
        const okIdx = opts.findIndex((o) => o.ok && o.t.trim());
        if (okIdx < 0) { if (!confirm("Du har ikke markeret et rigtigt svar. Gem alligevel?")) return; }
        else correct = lines.slice(0, okIdx).filter(Boolean).length;
      }
      const r = fromLocalInput(rel.value), c = kindVal === "info" ? null : fromLocalInput(clo.value);
      if (r && c && Date.parse(c) <= Date.parse(r)) return toast("Deadline skal ligge efter frigivelsen", "bad");
      try {
        let roundId = D.rounds.length ? Number(round.value) : null;
        if (!roundId) roundId = await rpc("admin_save_round", { p_id: null, p_sort: 1, p_title: "Dagens udfordring", p_intro: "" });
        const sameRound = D.questions.filter((x) => x.round_id === roundId);
        const savedId = await rpc("admin_save_question", {
          p_id: q.id || null, p_round: roundId, p_sort: q.id ? (q.sort || 0) : nextSort(sameRound),
          p_kind: kindVal, p_prompt: prompt.value.trim(),
          p_media_url: mp.url, p_media_type: mp.type,
          p_options: (kindVal === "quiz" || kindVal === "poll") ? clean : [],
          p_correct: correct,
          p_points: (kindVal === "poll" || kindVal === "info") ? 0 : (Number(points.value) || 0),
          p_release_at: r, p_close_at: c,
          p_time_limit: (kindVal === "quiz" || kindVal === "text" || kindVal === "poll") && Number(limit.value) >= 3 ? Math.round(Number(limit.value)) : null,
          p_vote_enabled: (kindVal === "photo" || kindVal === "text") && voteOn.checked,
          p_allow_self_vote: selfOk.checked,
          p_title: title.value.trim()
        });
        if (kindVal === "quiz" || kindVal === "text" || kindVal === "poll") await rpc("admin_set_intro", { p_id: savedId || q.id, p_intro: Number(limit.value) > 0 ? intro.value.trim() : "" });
        if (kindVal === "photo" || kindVal === "text") {
          const vc = voteOn.checked ? fromLocalInput(voteClose.value) : null;
          if (vc && c && Date.parse(vc) <= Date.parse(c)) toast("Bemærk: afstemningen lukker før opgaven", "bad");
          await rpc("admin_set_vote_close", { p_id: savedId || q.id, p_vote_close_at: vc });
          await rpc("admin_set_vote_points", { p_id: savedId || q.id, p_points: voteOn.checked ? (Number(votePts.value) || 0) : 0 });
        }
        await rpc("admin_set_secret", { p_id: savedId || q.id, p_player: target.value ? Number(target.value) : null, p_reveal: !!target.value && reveal.checked });
        if (kindVal !== "info" && kindVal !== "quiz") await rpc("admin_set_lock", { p_id: savedId || q.id, p_on: lockAns.checked });
        if (kindVal !== "info") await rpc("admin_set_show_rules", { p_id: savedId || q.id, p_on: showRules.checked });
        if (kindVal !== "info") await rpc("admin_set_auto_publish", { p_id: savedId || q.id, p_on: autoPub.checked });
        if (kindVal !== "info") await rpc("admin_set_point_rules", {
          p_id: savedId || q.id, p_correct: Number(points.value) || 0, p_wrong: kindVal === "quiz" ? (Number(pWrong.value) || 0) : 0,
          p_fastest: Number(pFast.value) || 0, p_slowest: Number(pSlow.value) || 0, p_missing: Number(pMiss.value) || 0
        });
        toast("Gemt"); editing = null; load(true);
      } catch (e) { /* toast vist */ }
    };
    if (kindVal !== "info") parts.push(el("label", { class: "chk auto-pub" }, [autoPub, " 🏆 Offentliggør stillingen automatisk, når pointene for opgaven er givet"]));
    parts.push(el("div", { class: "row form-actions" }, [
      el("button", { class: "btn", text: "Gem", onclick: save }),
      el("button", { class: "btn ghost", text: "Annullér", onclick: stopEdit }),
      q.id ? el("button", { class: "btn ghost", text: "Kopiér som ny", title: "Ny opgave med samme indhold, tider en dag senere", onclick: () => startEdit({ type: "question", id: null, round_id: q.round_id, copyFrom: q, top: true }) }) : null,
      q.id ? el("button", { class: "btn ghost", text: "Slet", onclick: async () => {
        if (!confirm("Slet opgaven og dens svar?")) return;
        try { await rpc("admin_delete_question", { p_id: q.id }); editing = null; toast("Slettet"); load(true); } catch (e) { /* */ }
      } }) : null
    ]));
    return el("div", { class: "card form editbox" }, parts);
  }

  // Robust tidslæsning (Safari kan ikke læse "2026-11-29 18:54:09+00")
  function parseTs(s) {
    if (!s) return NaN;
    let t = Date.parse(s);
    if (isNaN(t)) t = Date.parse(String(s).replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));
    return t;
  }

  // ---------- Offentliggørelse af stillingen ----------
  function unpublished() {
    const at = parseTs(D.settingsMap.score_published_at) || 0;
    return D.points.filter((p) => Date.parse(p.created_at) > at);
  }

  // ---------- Drejebog: alt, hvad appen selv gør på et tidspunkt ----------
  function scrollToEdit() { setTimeout(() => { const f = document.querySelector(".editbox"); if (f) f.scrollIntoView({ block: "start", behavior: "smooth" }); }, 60); }
  function timelineEvents() {
    const ev = [];
    // Hver linje starter med, hvad det er: Besked, Opgave, Programpunkt, Afstemning, Stilling
    const add = (at, icon, kind, text, open) => { if (at && !isNaN(parseTs(at))) ev.push({ t: parseTs(at), icon, kind, text, open }); };
    const name = (q) => (q.target_player_id ? "🕵️ " + firstName(q.target_player_id) + ": " : "") + (q.title || ((KIND_LABEL[q.kind] || "Opgave") + ": " + (q.prompt || "").slice(0, 40)));
    for (const q of D.questions) {
      const edit = () => { switchTab("control"); startEdit({ type: "question", id: q.id }); scrollToEdit(); };
      if (!q.released && q.release_at) add(q.release_at, "🎯", "Opgave frigives", name(q), edit);
      if (q.kind !== "info" && !q.closed && q.close_at) add(q.close_at, "🔒", "Opgave lukker", name(q), edit);
      if (q.vote_enabled && q.vote_close_at && !q.vote_state && q.close_at) add(new Date(parseTs(q.close_at) + 1000).toISOString(), "🗳️", "Afstemning åbner", name(q), edit);
      if (q.vote_enabled && q.vote_close_at && q.vote_state !== "closed") add(q.vote_close_at, "🗳️", "Afstemning lukker", name(q) + (q.pts_vote_winner ? " – vinderen får " + q.pts_vote_winner + "p" : ""), edit);
    }
    for (const s of D.stops) if (!s.released && s.release_at) add(s.release_at, "🗺️", "Programpunkt", (s.time_label ? s.time_label + " " : "") + s.title, () => { switchTab("control"); startEdit({ type: "stop", id: s.id }); scrollToEdit(); });
    for (const m of D.messages) if (!m.pushed && m.release_at) add(m.release_at, "📣", "Besked", (m.body || "").slice(0, 60) + (m.silent ? " 🔕" : ""), () => switchTab("msgs"));
    for (const z of (D.score_schedule || [])) if (!z.done) add(z.at, "🏆", "Stilling", "opdateres (hvis der er nye point)", () => switchTab("points"));
    const now = Date.now();
    return ev.filter((e) => e.t >= now - 60000).sort((a, b) => a.t - b.t);
  }
  let timelineAll = false;
  function renderTimeline() {
    const ev = timelineEvents();
    const now = Date.now();
    const shown = timelineAll ? ev : ev.filter((e) => e.t <= now + 24 * 3600000);
    const card = el("div", { class: "card" }, [
      el("h3", { text: "🕒 Drejebog" }),
      el("p", { class: "sub", text: "Alt, hvad appen selv gør på et tidspunkt. Tryk på en linje for at rette den." })
    ]);
    if (!shown.length) card.appendChild(el("p", { class: "muted", text: timelineAll ? "Intet planlagt." : "Intet planlagt de næste 24 timer." }));
    let lastDay = "";
    const today = new Date().toDateString(), tomorrow = new Date(now + 86400000).toDateString();
    for (const e of shown) {
      const d = new Date(e.t);
      const ds = d.toDateString();
      if (ds !== lastDay) {
        lastDay = ds;
        card.appendChild(el("div", { class: "tl-day", text: ds === today ? "I dag" : ds === tomorrow ? "I morgen" : (() => { const t = d.toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long" }); return t.charAt(0).toUpperCase() + t.slice(1); })() }));
      }
      const soon = e.t - now < 3600000;
      card.appendChild(el("button", { class: "tl-item" + (soon ? " soon" : ""), onclick: e.open }, [
        el("span", { class: "tl-time", text: d.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }).replace(".", ":") }),
        el("span", { class: "tl-icon", text: e.icon }),
        el("span", { class: "tl-text" }, [el("b", { class: "tl-kind", text: e.kind + ": " }), e.text])
      ]));
    }
    if (ev.length > shown.length || timelineAll) card.appendChild(el("button", { class: "btn small ghost", text: timelineAll ? "Vis kun de næste 24 timer" : "Vis alt planlagt (" + ev.length + ")", onclick: () => { timelineAll = !timelineAll; render(true); } }));
    const manualStops = D.stops.filter((s) => !s.released && !s.release_at).length;
    const manualQs = D.questions.filter((q) => !q.released && !q.release_at).length;
    if (manualStops || manualQs) card.appendChild(el("p", { class: "sub", text: "Uden tidspunkt – venter på dig: " + [manualQs ? manualQs + (manualQs === 1 ? " opgave" : " opgaver") : "", manualStops ? manualStops + (manualStops === 1 ? " programpunkt" : " programpunkter") : ""].filter(Boolean).join(" og ") + "." }));
    main.appendChild(card);
    const pc = publishCard(false);
    if (pc) main.appendChild(pc);
  }

  function scheduleCard() {
    const list = (D.score_schedule || []);
    const when = dtInput(null);
    const msg = el("input", { type: "checkbox", checked: true });
    const card = el("div", { class: "card" }, [
      el("h3", { text: "⏰ Planlagte opdateringer af stillingen" }),
      el("p", { class: "sub", text: "På tidspunktet offentliggøres stillingen – men kun hvis der er kommet nye point siden sidst." })
    ]);
    for (const z of list) {
      card.appendChild(el("div", { class: "row small" }, [
        el("span", { class: "grow", text: (z.done ? "✓ " : "⏰ ") + fmtWhen(z.at) + (z.done ? " – " + (z.result || "kørt") : z.send_message ? " · med besked" : " · uden besked") }),
        z.done ? null : el("button", { class: "btn small ghost", text: "Slet", onclick: () => act("admin_score_schedule_delete", { p_id: z.id }, "Slettet") })
      ]));
    }
    card.appendChild(dtField("Nyt tidspunkt", when));
    card.appendChild(el("label", { class: "chk" }, [msg, " Send beskeden \"Stillingen er opdateret 🏆\""]));
    card.appendChild(el("button", { class: "btn", text: "Planlæg opdatering", onclick: () => {
      const at = fromLocalInput(when.value);
      if (!at) return toast("Vælg et tidspunkt");
      if (Date.parse(at) <= Date.now()) return toast("Tidspunktet er allerede passeret", "bad");
      act("admin_score_schedule_add", { p_at: at, p_msg: msg.checked }, "Planlagt til " + fmtWhen(at) + " ⏰");
    } }));
    return card;
  }

  function publishCard(always) {
    const n = unpublished().length;
    if (!n && !always) return null;
    const at = D.settingsMap.score_published_at;
    const msg = el("input", { type: "checkbox", checked: true });
    return el("div", { class: "card publish" + (n ? " pending" : "") }, [
      el("h3", { text: n ? "🏆 " + n + (n === 1 ? " ny pointgivning" : " nye pointgivninger") + " er ikke vist endnu" : "🏆 Spillerne ser den nyeste stilling" }),
      el("p", { class: "sub", text: "Spillerne ser stillingen, som den var " + (!isNaN(parseTs(at)) ? fmtWhen(new Date(parseTs(at)).toISOString()) : "–") + ". Nye point vises først, når du offentliggør." }),
      n ? el("label", { class: "chk" }, [msg, " Send også beskeden \"Stillingen er opdateret 🏆\""]) : null,
      n ? el("button", { class: "btn", text: "Offentliggør stillingen nu", onclick: () =>
        act("admin_publish_scores", { p_message: msg.checked ? "Stillingen er opdateret 🏆 Tjek fanen 'Stilling'." : "" }, "Stillingen er offentliggjort 🏆") }) : null
    ]);
  }

  // ---------- Point ----------
  function totals() {
    const t = new Map(D.players.map((p) => [p.id, 0]));
    for (const p of D.points) t.set(p.player_id, (t.get(p.player_id) || 0) + p.amount);
    return [...t.entries()].map(([id, pts]) => ({ id, pts })).sort((a, b) => b.pts - a.pts);
  }

  const openSpec = new Set();
  const openPlayers = new Set();
  function renderPoints() {
    // 1. Stillingen øverst med status for offentliggørelse
    const pendList = unpublished();
    const n = pendList.length;
    const at = D.settingsMap.score_published_at;
    const atTxt = !isNaN(parseTs(at)) ? fmtWhen(new Date(parseTs(at)).toISOString()) : "–";
    main.appendChild(el("h2", { class: "page-title", text: "Stilling" }));
    const msg = el("input", { type: "checkbox", checked: true });
    main.appendChild(n
      ? el("div", { class: "card score-status pending" }, [
          el("b", { text: "⚠️ Ikke opdateret – " + n + (n === 1 ? " ny pointgivning" : " nye pointgivninger") + " vises ikke for spillerne endnu" }),
          el("div", { class: "sub", text: "Spillerne ser stillingen fra " + atTxt + ". Nedenfor ser du den med de nye point." }),
          el("label", { class: "chk" }, [msg, " Send også beskeden \"Stillingen er opdateret 🏆\""]),
          el("button", { class: "btn", text: "Offentliggør stillingen nu", onclick: () =>
            act("admin_publish_scores", { p_message: msg.checked ? "Stillingen er opdateret 🏆 Tjek fanen 'Stilling'." : "" }, "Stillingen er offentliggjort 🏆") })
        ])
      : el("div", { class: "card score-status ok" }, [
          el("b", { text: "✅ Opdateret – spillerne ser den nyeste stilling" }),
          el("div", { class: "sub", text: "Senest offentliggjort " + atTxt })
        ]));
    const pendBy = new Map();
    for (const p of pendList) pendBy.set(p.player_id, (pendBy.get(p.player_id) || 0) + p.amount);
    const retiredIds = new Set(D.players.filter((p) => p.retired_at).map((p) => p.id));
    const ttAll = totals().map((r) => ({ id: r.id, pts: r.pts, name: name(r.id) })).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
    const tt = ttAll.filter((r) => !retiredIds.has(r.id));
    const ttOut = ttAll.filter((r) => retiredIds.has(r.id));
    const medals = ["🥇", "🥈", "🥉"];
    const mx = tt.length ? tt[0].pts : 0, mn = tt.length ? tt[tt.length - 1].pts : 0;
    const anyPts = tt.length > 1 && mn < mx;
    const firstTitles = ["Førerens trone", "Ubestridt mester", "Kongen af julefrokosten"];
    const board = el("ol", { class: "board" });
    let rank = 0, prev = null;
    tt.forEach((r, i) => {
      if (r.pts !== prev) { rank = i; prev = r.pts; }
      const isTop = anyPts && r.pts === mx, last = anyPts && r.pts === mn;
      const pd = pendBy.get(r.id) || 0;
      const isOpen = openSpec.has(r.id);
      board.appendChild(el("li", { class: (isTop ? "top " : "") + (last ? "last" : "") + " clickable" + (isOpen ? " open" : ""), onclick: () => { isOpen ? openSpec.delete(r.id) : openSpec.add(r.id); render(true); } }, [
        el("span", { class: "rank", text: isTop ? "👑" : last ? "💩" : medals[rank] || String(rank + 1) }),
        el("span", { class: "name" }, [
          r.name,
          isTop ? el("small", { class: "tag-line", text: "🏆 " + (((D.players.find((x) => x.id === r.id) || {}).leader_text) || (D.settingsMap || {}).first_title || firstTitles[(r.id || 0) % firstTitles.length]) }) : null,
          last ? el("small", { class: "tag-line", text: ((D.players.find((x) => x.id === r.id) || {}).last_text) || (D.settingsMap || {}).last_title || "Bundskraber – det er fandme noget lort at ligge her 🪠" }) : null
        ]),
        pd ? el("span", { class: "pend-delta", text: (pd > 0 ? "+" : "") + pd + " ikke vist" }) : null,
        el("span", { class: "score", text: String(r.pts) }),
        el("span", { class: "chev", text: isOpen ? "▴" : "▾" })
      ]));
      if (isOpen) {
        const at = parseTs(D.settingsMap.score_published_at) || 0;
        board.appendChild(el("li", { class: "spec-li" }, [window.HH.pointSpec(D.points.filter((p) => p.player_id === r.id), (p) => Date.parse(p.created_at) > at)]));
      }
    });
    main.appendChild(board);
    if (ttOut.length) {
      const at0 = parseTs(D.settingsMap.score_published_at) || 0;
      main.appendChild(el("div", { class: "retired-box" }, [
        el("div", { class: "retired-head", text: "🦠 Udgået" }),
        el("ol", { class: "board retired" }, ttOut.flatMap((r) => {
          const isOpen = openSpec.has(r.id);
          const pd = pendBy.get(r.id) || 0;
          const li = el("li", { class: "clickable" + (isOpen ? " open" : ""), onclick: () => { isOpen ? openSpec.delete(r.id) : openSpec.add(r.id); render(true); } }, [
            el("span", { class: "rank", text: "🦠" }),
            el("span", { class: "name", text: r.name }),
            pd ? el("span", { class: "pend-delta", text: (pd > 0 ? "+" : "") + pd + " ikke vist" }) : null,
            el("span", { class: "score", text: String(r.pts) }),
            el("span", { class: "chev", text: isOpen ? "▴" : "▾" })
          ]);
          return isOpen ? [li, el("li", { class: "spec-li" }, [window.HH.pointSpec(D.points.filter((p) => p.player_id === r.id), (p) => Date.parse(p.created_at) > at0)])] : [li];
        }))
      ]));
    }
    main.appendChild(el("p", { class: "sub", style: "text-align:center", text: "Tryk på et navn for at se specifikationen." }));

    // 2. Giv eller tag point (kompakt)
    const boxes = D.players.map((p) => ({ p, cb: el("input", { type: "checkbox" }) }));
    const reason = el("input", { type: "text", placeholder: "Hvorfor? (fx 'Mødte op til tiden')", maxlength: 200 });
    const custom = el("input", { type: "number", placeholder: "Antal", step: 1 });
    const selected = () => boxes.filter((b) => b.cb.checked).map((b) => b.p.id);
    const give = async (v) => {
      const ids = selected();
      if (!ids.length) return toast("Vælg mindst én spiller");
      if (!v) return toast("Vælg et antal");
      try {
        for (const id of ids) await rpc("admin_award", { p_player: id, p_amount: v, p_reason: reason.value.trim(), p_question: null });
        toast((v > 0 ? "+" : "") + v + " til " + (ids.length === D.players.length ? "alle" : ids.map(first).join(", ")));
        load(true);
      } catch (e) { /* toast vist */ }
    };
    main.appendChild(el("div", { class: "card form give-card" }, [
      el("div", { class: "row" }, [
        el("h3", { class: "grow", text: "🏆 Giv eller tag point" }),
        el("button", { class: "link dark", text: "Alle", onclick: () => boxes.forEach((b) => { b.cb.checked = true; }) }),
        el("button", { class: "link dark", text: "Ingen", onclick: () => boxes.forEach((b) => { b.cb.checked = false; }) })
      ]),
      el("div", { class: "chips" }, boxes.map((b) => el("label", { class: "chip" }, [b.cb, el("span", { text: first(b.p.id) })]))),
      reason,
      el("div", { class: "give-row" }, [1, 2, 3, -1, -2, -5].map((v) =>
        el("button", { class: "btn small " + (v < 0 ? "secondary" : ""), text: (v > 0 ? "+" : "") + v, onclick: () => give(v) }))
        .concat([custom, el("button", { class: "btn small", text: "Giv", onclick: () => give(Number(custom.value)) })]))
    ]));

    // 3. Planlagte opdateringer af stillingen
    main.appendChild(scheduleCard());

    // 4. Alle point
    const log = el("div", { class: "card" }, [el("h3", { text: "Alle point" })]);
    if (!D.points.length) log.appendChild(el("p", { class: "sub", text: "Ingen point endnu." }));
    const pend = new Set(unpublished().map((p) => p.id));
    for (const p of D.points) {
      log.appendChild(el("div", { class: "item" }, [
        pend.has(p.id) ? el("span", { class: "pill plan", text: "Ikke vist" }) : null,
        el("b", { class: p.amount < 0 ? "neg" : "", text: (p.amount > 0 ? "+" : "") + p.amount }),
        el("div", { class: "grow" }, [el("div", { text: first(p.player_id) + (p.reason ? " · " + p.reason : "") }), el("div", { class: "sub", text: fmtDayTime(p.created_at) })]),
        el("button", { class: "btn small ghost", text: p.note ? "Ret kommentar" : "Kommentar", onclick: () => {
          const n = prompt("Kommentar til " + first(p.player_id) + " (vises efter opgaven):", p.note || "");
          if (n === null) return;
          act("admin_point_note", { p_id: p.id, p_note: n }, n.trim() ? "Kommentar gemt" : "Kommentar fjernet");
        } }),
        el("button", { class: "btn small ghost", text: "Slet", onclick: () => { if (confirm("Slet denne pointgivning?")) act("admin_delete_point", { p_id: p.id }, "Slettet"); } })
      ]));
    }
    main.appendChild(log);
  }

  // ---------- Beskeder ----------
  function renderMsgs() {
    const ta = el("textarea", { rows: 3, maxlength: 2000, placeholder: "Skriv en besked til alle… (indsæt et YouTube-link, så vises videoen i beskeden)" });
    ta.value = msgDraft.text;
    const mp = mediaPicker(msgDraft.url, msgDraft.type);
    const when = dtInput(null);
    when.value = msgDraft.when;
    const notif = el("input", { type: "checkbox", checked: msgDraft.notify !== false });
    composer = { ta, when, mp, notif };
    const send = (text) => {
      const t = (text !== undefined ? text : ta.value).trim();
      const withMedia = text === undefined && mp.url;
      if (!t && !withMedia) return toast("Skriv noget eller vedhæft et billede/en video");
      const at = text === undefined ? fromLocalInput(when.value) : null;
      if (at && Date.parse(at) <= Date.now()) return toast("Tidspunktet er allerede passeret – ret det, eller ryd feltet for at sende nu. Din tekst er gemt.", "bad");
      const sentText = text === undefined;
      const silent = !notif.checked;
      rpc("admin_message_send", { p_body: t, p_media_url: withMedia ? mp.url : "", p_media_type: withMedia ? mp.type : "", p_release_at: at, p_silent: silent })
        .then(() => {
          toast((at ? "Planlagt til " + fmtWhen(at) + " ⏰" : "Besked sendt 📣") + (silent ? " · uden notifikation 🔕" : ""));
          if (sentText) { msgDraft = { text: "", when: "", url: "", type: "", notify: true }; composer = null; }
          return load(true);
        })
        .catch(() => { /* toast vist – teksten bliver stående */ });
    };
    const templates = [
      "Taxaen er her om 5 minutter! 🚕",
      "Dagens spørgsmål er klar 🎯 Tjek fanen 'Nu'.",
      "Drik op, vi går videre om 10 minutter 🍺",
      "Stillingen er opdateret 🏆",
      "Fotoopgave! Tjek 'Nu' 📸"
    ];
    main.appendChild(el("div", { class: "card form" }, [
      el("h3", { text: "📣 Send besked til alle" }), ta,
      window.HH.mentionSuggest(ta, D.players.map((p) => p.name.split(" ")[0]), () => { msgDraft.text = ta.value; }),
      el("p", { class: "sub", text: "Skriv @ og et navn (fx @Kim) for at tagge – den, du tagger, får en notifikation, også når beskeden sendes uden." }),
      field("Billede eller video (valgfrit)", mp.box),
      el("details", { open: !!msgDraft.when }, [el("summary", { text: "⏰ Send senere (valgfrit)" }), dtField("Sendes automatisk", when, "Tomt = sendes med det samme.")]),
      el("label", { class: "chk notif-chk" }, [notif, " 🔔 Send notifikation til spillernes telefoner"]),
      el("p", { class: "sub", text: "Uden flueben lægges beskeden bare i appen under Beskeder – ingen telefoner bipper. Gælder også de hurtige beskeder." }),
      el("button", { class: "btn", text: "Send", onclick: () => send() }),
      el("details", {}, [el("summary", { text: "Hurtige beskeder" }),
        el("div", { class: "form" }, templates.map((t) => el("button", { class: "btn small ghost", text: t, onclick: () => send(t) })))])
    ]));

    const list = el("div", { class: "card" }, [el("h3", { text: "Beskeder" })]);
    for (const m of D.messages) {
      if (editingMsg === m.id) {
        const edit = el("textarea", { rows: 4, maxlength: 2000 });
        edit.value = m.body;
        const emp = mediaPicker(m.media_url, m.media_type);
        const planned = !m.pushed && m.release_at;
        const ewhen = dtInput(planned ? m.release_at : null);
        list.appendChild(el("div", { class: "item editbox", style: "flex-direction:column;align-items:stretch" }, [
          edit, emp.box,
          planned ? dtField("Sendes automatisk", ewhen, "Tomt = sendes med det samme, når du gemmer.") : null,
          el("div", { class: "row" }, [
            el("button", { class: "btn small", text: "Gem", onclick: () => {
              const t = edit.value.trim();
              if (!t && !emp.url) return toast("Beskeden må ikke være tom");
              editingMsg = null;
              act("admin_edit_message", { p_id: m.id, p_body: t, p_media_url: emp.url, p_media_type: emp.type }, "Besked rettet")
                .then(() => { if (planned) act("admin_message_time", { p_id: m.id, p_release_at: fromLocalInput(ewhen.value) }, fromLocalInput(ewhen.value) ? "Tidspunkt gemt" : "Besked sendt 📣"); });
            } }),
            el("button", { class: "btn small ghost", text: "Annullér", onclick: () => { editingMsg = null; render(true); } })
          ])
        ]));
        continue;
      }
      const thumb = media(m.media_url, m.media_type);
      list.appendChild(el("div", { class: "item msgbox" + (m.player_id ? " from-player" : ""), style: "display:block" }, [
        el("div", {}, [
          // Navn og knapper på samme linje, så selve teksten får hele bredden
          el("div", { class: "row", style: "justify-content:space-between;align-items:center;gap:8px;flex-wrap:nowrap" }, [
            el("b", { class: m.player_id ? "sub" : "", text: m.player_id ? "💬 " + first(m.player_id) : "📣 Masteren" }),
            el("div", { class: "row", style: "gap:6px;flex-wrap:nowrap" }, [
              m.player_id ? null : el("button", { class: "btn small ghost", text: "Ret", onclick: () => { editingMsg = m.id; editing = null; render(true); } }),
              el("button", { class: "btn small ghost", text: "Slet", onclick: () => { if (confirm("Slet beskeden?")) act("admin_delete_message", { p_id: m.id }, "Slettet"); } })
            ])
          ]),
          m.body ? richText("msg-body", m.body) : null,
          youtubeEmbed(m.body),
          thumb ? el("div", { class: "msg-thumb" }, [thumb]) : null,
          !m.player_id && m.silent ? el("span", { class: "pill silent", text: "🔕 Uden notifikation" }) : null,
          !m.pushed && m.release_at
            ? el("div", { class: "row" }, [el("span", { class: "pill plan", text: "⏰ Sendes " + fmtWhen(m.release_at) }),
                el("button", { class: "link dark", text: m.silent ? "🔔 Med notifikation" : "🔕 Uden notifikation", onclick: () => act("admin_message_silent", { p_id: m.id, p_silent: !m.silent }, m.silent ? "Sendes med notifikation" : "Sendes uden notifikation") }),
                el("button", { class: "link dark", text: "Send nu", onclick: () => { if (confirm("Send beskeden til alle nu?")) act("admin_message_time", { p_id: m.id, p_release_at: null }, "Besked sendt 📣"); } })])
            : el("div", { class: "sub", text: fmtDayTime(m.created_at) })
        ])
      ]));
    }
    main.appendChild(list);

  }

  // ---------- Billeder ----------
  let photoFilter = "all";
  function renderPhotos() {
    const qName = (q) => q ? (q.title || (q.prompt || "").split("\n")[0].slice(0, 50)) : "";
    const items = [
      ...(D.photos || []).map((p) => ({ url: p.url, player: p.player_id, text: p.caption, at: p.created_at, id: p.id, shared: true })),
      ...D.answers.filter((a) => a.photo_url).map((a) => {
        const q = D.questions.find((x) => x.id === a.question_id);
        return { url: a.photo_url, player: a.player_id, text: qName(q) + (a.answer ? " · 💬 " + a.answer : ""), at: a.created_at, taken: a.taken_at, qid: a.question_id, hidden: q ? !closedEff(q) : false };
      })
    ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));

    const tasksWithPhotos = [...new Set(items.filter((i) => i.qid).map((i) => i.qid))]
      .map((id) => D.questions.find((q) => q.id === id)).filter(Boolean);
    const sel = el("select", { onchange: () => { photoFilter = sel.value; render(true); } }, [
      el("option", { value: "all", text: "Alle billeder (" + items.length + ")" }),
      el("option", { value: "shared", text: "Delt af spillerne (" + items.filter((i) => i.shared).length + ")" })
    ].concat(tasksWithPhotos.map((q) => el("option", { value: "q" + q.id, text: qName(q) + " (" + items.filter((i) => i.qid === q.id).length + ")" }))));
    sel.value = photoFilter;
    const shown = items.filter((i) => photoFilter === "all" || (photoFilter === "shared" ? i.shared : "q" + i.qid === photoFilter));

    main.appendChild(el("div", { class: "card form" }, [
      el("h3", { text: "📸 Billeder" }),
      el("p", { class: "sub", text: "Alle billeder – også fra opgaver, der stadig er åbne. Spillerne ser først opgavebilleder, når opgaven lukker." }),
      sel
    ]));
    if (!shown.length) { main.appendChild(el("p", { class: "muted light", text: "Ingen billeder endnu" })); return; }
    const grid = el("div", { class: "grid" });
    for (const it of shown) {
      grid.appendChild(el("figure", { class: it.hidden ? "hidden-photo" : "" }, [
        isVideoUrl(it.url) ? answerMedia(it.url, "") : el("a", { href: it.url, target: "_blank", rel: "noopener" }, [el("img", { src: it.url, alt: "", loading: "lazy" })]),
        el("figcaption", {}, [
          el("b", { text: first(it.player) }),
          it.text ? el("span", { text: it.text }) : null,
          el("span", { class: "sub", text: fmtDayTime(it.at) + (it.taken ? " · 📷 taget " + fmtDayTime(it.taken) : "") }),
          it.hidden ? el("span", { class: "pill plan", text: "🔒 Kun du kan se det endnu" }) : null,
          it.shared ? el("button", { class: "link dark", text: "Slet", onclick: () => { if (confirm("Slet billedet for alle?")) act("admin_delete_photo", { p_id: it.id }, "Slettet"); } }) : null
        ])
      ]));
    }
    main.appendChild(grid);
  }

  // ---------- Opsætning ----------
  // Notifikationer til masterens egne enheder
  const VAPID_PUBLIC = "BNe2ndrW5MVfI_fyjPj5awXim7kTgF8_567xOamivtQKA8CG4Rnj1TlLtTPVXT1t0Qn8SFWSl7_ftHjsrBXc0zk";
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  const isIOSDev = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  function b64ToBytes(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function masterSubscribe() {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return toast("Notifikationer blev ikke tilladt", "bad");
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC) });
      const j = sub.toJSON();
      await rpc("admin_save_push", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
      localStorage.setItem("hh_master_push", "1");
      toast("🔔 Du får nu de samme notifikationer som spillerne");
      render(true);
    } catch (e) { console.error(e); toast("Kunne ikke slå notifikationer til", "bad"); }
  }
  function masterPushCard() {
    const card = el("div", { class: "card" }, [el("h3", { text: "🔔 Notifikationer til dig" }),
      el("p", { class: "sub", text: "Få de samme notifikationer som spillerne på denne enhed, så du kan se, at de kommer ud." })]);
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (isIOSDev && !standalone()) {
      card.appendChild(el("p", { text: "På iPhone skal masterdelen først lægges på hjemmeskærmen: tryk Del-knappen ⬆️ i Safari → \"Føj til hjemmeskærm\". Åbn den derfra, log ind og tryk på knappen her." }));
      return card;
    }
    if (!supported) { card.appendChild(el("p", { text: "Denne browser understøtter ikke notifikationer." })); return card; }
    const on = Notification.permission === "granted" && localStorage.getItem("hh_master_push");
    card.appendChild(el("button", { class: "btn" + (on ? " ghost" : ""), text: on ? "✅ Slået til – tryk for at forny" : "Slå notifikationer til", onclick: masterSubscribe }));
    return card;
  }

  function renderSettings() {
    main.appendChild(masterPushCard());
    // Fejlsøgning af bundmenuen på iPhone: viser skærmens mål live (tag et skærmbillede, når menuen hænger)
    const dbg = el("div", { class: "sub", style: "font-family:monospace;font-size:12px;margin:6px 0 12px" });
    const upd = () => {
      if (!dbg.isConnected) return clearInterval(iv);
      const vv = window.visualViewport, bar = document.getElementById("tabs");
      const r = bar ? bar.getBoundingClientRect() : { top: 0, bottom: 0 };
      dbg.textContent = "📏 skærm " + screen.width + "×" + screen.height + " · vindue " + innerWidth + "×" + innerHeight +
        " · vv " + (vv ? Math.round(vv.width) + "×" + Math.round(vv.height) + " +" + Math.round(vv.offsetTop) : "-") +
        " · scroll " + Math.round(scrollY) + " · menu " + Math.round(r.top) + "–" + Math.round(r.bottom) +
        " · flyt " + (bar ? bar.style.transform || "0" : "-") + " · app " + (navigator.standalone ? "ja" : "nej");
    };
    const iv = setInterval(upd, 1000); setTimeout(upd, 50);
    main.appendChild(dbg);
    const S = D.settingsMap;
    const inputs = {
      title: el("input", { type: "text", value: S.title || "" }),
      start_at: el("input", { type: "datetime-local", value: toLocalInput(S.start_at) }),
      meet_text: el("input", { type: "text", value: S.meet_text || "" }),
      bring_text: el("textarea", { rows: 2 }),
      first_title: el("input", { type: "text", value: S.first_title || "", placeholder: "Førerens trone" }),
      last_title: el("input", { type: "text", value: S.last_title || "" })
    };
    inputs.bring_text.value = S.bring_text || "";
    main.appendChild(el("div", { class: "card form" }, [
      el("h3", { text: "⚙️ Forsiden" }),
      field("Titel", inputs.title),
      field("Nedtælling til", inputs.start_at),
      field("Mødested-tekst", inputs.meet_text),
      field("Medbring-tekst", inputs.bring_text),
      field("👑 Standard tekst under førstepladsen i stillingen", inputs.first_title, "Bruges, når spilleren ikke har sin egen tekst."),
      field("💩 Standard tekst under sidstepladsen i stillingen", inputs.last_title, "Bruges, når spilleren ikke har sin egen tekst."),
      el("button", { class: "btn", text: "Gem", onclick: async () => {
        const start = fromLocalInput(inputs.start_at.value);
        if (!start) return toast("Vælg dato og tid for nedtællingen", "bad");
        try {
          await rpc("admin_set_setting", { p_key: "title", p_value: inputs.title.value.trim() });
          await rpc("admin_set_setting", { p_key: "start_at", p_value: start });
          await rpc("admin_set_setting", { p_key: "meet_text", p_value: inputs.meet_text.value.trim() });
          await rpc("admin_set_setting", { p_key: "bring_text", p_value: inputs.bring_text.value.trim() });
          await rpc("admin_set_setting", { p_key: "first_title", p_value: inputs.first_title.value.trim() });
          await rpc("admin_set_setting", { p_key: "last_title", p_value: inputs.last_title.value.trim() });
          toast("Gemt"); load(true);
        } catch (e) { /* */ }
      } })
    ]));

    const pl = el("div", { class: "card" }, [el("h3", { text: "👥 Spillere" }),
      el("p", { class: "sub", text: "Tryk på et navn for at se og ændre indstillingerne." })]);
    const standing = totals().filter((r) => !D.players.some((x) => x.id === r.id && x.retired_at));
    const stMax = standing.length ? Math.max(...standing.map((r) => r.pts)) : 0;
    const stMin = standing.length ? Math.min(...standing.map((r) => r.pts)) : 0;
    const stAny = standing.length > 1 && stMin < stMax;
    const ptsOf = new Map(standing.map((r) => [r.id, r.pts]));
    for (const p of D.players) {
      const isOpen = openPlayers.has(p.id);
      const isLead = stAny && !p.retired_at && ptsOf.get(p.id) === stMax;
      const isLast = stAny && !p.retired_at && ptsOf.get(p.id) === stMin;
      const row = el("div", { class: "pl-row clickable" + (isOpen ? " open" : ""), onclick: () => { isOpen ? openPlayers.delete(p.id) : openPlayers.add(p.id); render(true); } }, [
        el("span", { class: "grow pl-name" + (p.retired_at ? " out" : ""), text: p.name }),
        isLead ? el("span", { class: "pl-badge gold", text: "👑" }) : null,
        isLast ? el("span", { class: "pl-badge brown", text: "💩" }) : null,
        p.retired_at ? el("span", { class: "pl-badge out", text: "🦠" }) : null,
        el("span", { class: "chev", text: isOpen ? "▴" : "▾" })
      ]);
      pl.appendChild(row);
      if (!isOpen) continue;
      const lt = el("input", { type: "text", maxlength: 120, value: p.leader_text || "", placeholder: "fx Vores allesammens SSP-medarbejder har taget tronen" });
      const bt = el("input", { type: "text", maxlength: 120, value: p.last_text || "", placeholder: (D.settingsMap || {}).last_title || "Bundskraber – det er fandme noget lort at ligge her 🪠" });
      const out = el("input", { type: "checkbox", checked: !!p.retired_at });
      pl.appendChild(el("div", { class: "pl-detail form" }, [
        el("div", { class: "row" }, [
          el("div", { class: "grow sub", text: p.joined_at ? "Logget ind " + fmtDayTime(p.joined_at) : "Ikke logget ind endnu" }),
          p.joined_at ? el("button", { class: "btn small ghost", text: "Nulstil login", onclick: () => {
            if (confirm("Nulstil " + p.name + "? Telefonen glemmer navnet, og navnet kan vælges igen. Point bevares.")) act("admin_reset_player", { p_id: p.id }, "Nulstillet");
          } }) : null
        ]),
        field("👑 Tekst under navnet, når han fører", lt, "Tom = standardteksten for førstepladsen."),
        field("💩 Tekst under navnet, når han er bundskraber", bt, "Tom = den fælles bundskraber-tekst."),
        el("label", { class: "chk" }, [out, " 🦠 Udgået"]),
        el("div", { class: "sub", text: "Står i en grå boks under bundskraberen og får ikke −1 for manglende bidrag." }),
        el("div", { class: "row" }, [el("div", { class: "grow" }),
          el("button", { class: "btn small", text: "Gem", onclick: () => act("admin_set_player", { p_id: p.id, p_leader_text: lt.value, p_last_text: bt.value, p_retired: out.checked }, "Gemt for " + p.name.split(" ")[0]) })])
      ]));
    }
    const newName = el("input", { type: "text", placeholder: "Nyt navn" });
    pl.appendChild(el("div", { class: "row" }, [el("div", { class: "grow" }, [newName]),
      el("button", { class: "btn small", text: "Tilføj", onclick: () => { if (newName.value.trim()) act("admin_add_player", { p_name: newName.value.trim() }, "Tilføjet"); } })]));
    main.appendChild(pl);

    main.appendChild(el("div", { class: "card form danger" }, [
      el("h3", { text: "⚠️ Nulstil spillet" }),
      el("p", { class: "sub", text: "Sletter ALLE point, svar, alle billeder og timere samt beskederne \"Stillingen er opdateret\", og logger alle spillere ud, så de skal vælge navn igen. Opgaver, runder, program og dine øvrige beskeder bliver liggende." }),
      el("button", { class: "btn", text: "Nulstil alle point og logins", onclick: async () => {
        if (!confirm("ADVARSEL: Er du sikker? Alle point, svar og logins bliver slettet. Det kan ikke fortrydes.")) return;
        const typed = prompt("Skriv NULSTIL for at bekræfte:");
        if ((typed || "").trim().toUpperCase() !== "NULSTIL") return toast("Ikke nulstillet");
        act("admin_reset_all", {}, "Spillet er nulstillet");
      } })
    ]));

    const link = location.href.replace(/admin\.html.*$/, "");
    main.appendChild(el("div", { class: "card form" }, [
      el("h3", { text: "🔗 Link til spillerne" }),
      el("input", { type: "text", value: link, readonly: true, onclick: (e) => e.target.select() }),
      el("button", { class: "btn small ghost", text: "Kopiér link", onclick: async () => { try { await navigator.clipboard.writeText(link); toast("Kopieret"); } catch (e) { toast("Markér og kopiér manuelt"); } } }),
      el("button", { class: "btn small ghost", text: "Log ud af masterdelen", onclick: logout })
    ]));
  }

  function switchTab(t) {
    tab = t;
    editing = null; editingMsg = null;
    for (const b of tabsNav.querySelectorAll("button")) b.classList.toggle("active", b.dataset.tab === t);
    window.scrollTo(0, 0);
    render(true);
  }

  tabsNav.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) switchTab(b.dataset.tab);
  });

  setInterval(() => { document.getElementById("clock").textContent = new Date().toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" }); }, 1000);

  if (!configured) {
    clear(main); main.appendChild(el("div", { class: "card error" }, [el("p", { text: "Indsæt Supabase-nøglerne i config.js først." })]));
  } else if (!db) {
    clear(main); main.appendChild(el("div", { class: "card error" }, [el("p", { text: "Kunne ikke indlæse Supabase. Genindlæs siden." })]));
  } else {
    load(true);
    watch(() => load(false), 15000);
  }
})();
