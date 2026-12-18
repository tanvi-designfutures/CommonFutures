// CommonFutures public page. Plain JavaScript, no libraries, no build step.
// Reads approved signals only, through the read-only public lists in Supabase.

const CONFIG = {
  api: "https://wohjvlttkqewdcfpztbx.supabase.co/rest/v1",
  // Publishable key: safe to show. It can only read the public lists.
  key: "sb_publishable_I6wV5Mvrq3qBRCYgTZOUMw_X-SK0pWa",
  // To fill in before going live:
  botUrl: "https://t.me/CommonFutures_Bot", // the Telegram bot's link
  contactEmail: "commonfuturesinfo@gmail.com", // the address people write to
  pageSize: 20,
};

const HORIZONS = {
  this_year: "This year",
  "2_5_years": "2–5 years",
  "5_10_years": "5–10 years",
  "10_plus_years": "10+ years",
  not_sure: "Not sure",
};
const KINDS = { grows: "Grows", collides: "Collides", reverses: "Reverses", wild_card: "Wild card" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const $ = (id) => document.getElementById(id);
const state = { view: "gallery", rows: [], total: 0, offset: 0, loading: false, request: 0, openId: null, search: null };

// ---------- data ----------
async function api(path, opts = {}) {
  const res = await fetch(`${CONFIG.api}/${path}`, {
    ...opts,
    headers: { apikey: CONFIG.key, Accept: "application/json", ...(opts.headers || {}) },
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return { data: await res.json(), range: res.headers.get("content-range") };
}

const arrLit = (v) => `{"${String(v).replace(/["\\]/g, "\\$&")}"}`;
const cleanTerm = (q) => q.replace(/[,()*:"\\%{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

const LIST_FIELDS = "id,what,keywords,themes,countries,regions,strength,flag_count,label";
// Search by meaning: a small read-only function turns the typed words into a fingerprint and
// returns the approved signals closest in meaning. Exact word matches always come first.
const MEANING_URL = "https://wohjvlttkqewdcfpztbx.supabase.co/functions/v1/search-signals";

function filterParams(p) {
  const topic = $("f-topic").value, country = $("f-country").value, bank = $("f-bank").value, horizon = $("f-horizon").value;
  if (topic) p.set("themes", `cs.${arrLit(topic)}`);
  if (country) p.set("countries", `cs.${arrLit(country)}`);
  if (bank) p.set("added_by", `eq.${bank}`);
  if (horizon) p.set("horizon", `eq.${horizon}`);
  return p;
}
const asPath = (p) => `public_signals?${p.toString().replace(/\+/g, "%20")}`;

function listQuery(offset) {
  const p = new URLSearchParams();
  p.set("select", LIST_FIELDS);
  p.set("order", "created_at.desc");
  p.set("limit", CONFIG.pageSize);
  p.set("offset", offset);
  return asPath(filterParams(p));
}

// Signals whose title, text or keywords contain the typed words.
function wordQuery(q) {
  const p = new URLSearchParams();
  p.set("select", LIST_FIELDS);
  p.set("order", "created_at.desc");
  p.set("limit", 300);
  const like = `*${q}*`;
  const parts = [`title.ilike.${like}`, `what.ilike.${like}`, `why.ilike.${like}`];
  if (!q.includes(" ")) parts.push(`keywords.cs.{${q}}`);
  p.set("or", `(${parts.join(",")})`);
  return asPath(filterParams(p));
}

// Signals close in meaning to the typed words, with the same filters, closest first.
async function meaningMatches(q) {
  try {
    const res = await fetch(`${MEANING_URL}?q=${encodeURIComponent(q)}`);
    if (!res.ok) return [];
    const { matches } = await res.json();
    const ids = (matches || []).map((m) => m.id).filter((id) => UUID.test(id));
    if (!ids.length) return [];
    const p = new URLSearchParams();
    p.set("select", LIST_FIELDS);
    p.set("id", `in.(${ids.join(",")})`);
    const { data } = await api(asPath(filterParams(p)));
    const rank = new Map(ids.map((id, i) => [id, i]));
    return data.sort((a, b) => rank.get(a.id) - rank.get(b.id));
  } catch (e) {
    return []; // word matches still show if this part can't run
  }
}

async function searchSignals(q) {
  const [words, meaning] = await Promise.all([api(wordQuery(q)).then((r) => r.data), meaningMatches(q)]);
  const seen = new Set(words.map((r) => r.id));
  const close = meaning.filter((r) => !seen.has(r.id));
  return { all: words.concat(close), wordCount: words.length, meaningCount: close.length };
}

async function loadSignals(reset) {
  const my = ++state.request;
  if (reset) { state.offset = 0; state.rows = []; state.search = null; }
  state.loading = true;
  $("load-more").disabled = true;
  if (reset) $("result-line").textContent = "Loading signals…";
  try {
    const q = cleanTerm($("f-q").value);
    if (q) {
      // A search gathers all its matches once, then shows them a page at a time.
      if (reset) {
        const found = await searchSignals(q);
        if (my !== state.request) return; // a newer search has started
        state.search = found;
        state.total = found.all.length;
      }
      state.rows = state.search.all.slice(0, state.rows.length + CONFIG.pageSize);
      state.offset = state.rows.length;
    } else {
      const { data, range } = await api(listQuery(state.offset), { headers: { Prefer: "count=exact" } });
      if (my !== state.request) return; // a newer search has started
      state.total = range ? Number(range.split("/")[1]) || 0 : data.length;
      state.rows = state.rows.concat(data);
      state.offset += data.length;
    }
    render();
  } catch (e) {
    if (my === state.request) $("result-line").textContent = "Signals couldn't load just now. Please try again later.";
  } finally {
    if (my === state.request) { state.loading = false; $("load-more").disabled = false; }
  }
}

// Counts come from one small lookup; filter choices from a light read of the tags of every approved signal.
const COUNTERS = ["c-signals", "c-topics", "c-countries", "c-banks", "c-people"];
async function loadCounts() {
  try {
    const { data: c } = await api("rpc/public_signal_counts", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const set = (id, v) => ($(id).textContent = Number.isFinite(v) ? v : "–");
    set("c-signals", c.signals); set("c-topics", c.topics); set("c-countries", c.countries);
    set("c-banks", c.banks); set("c-people", c.contributors);
  } catch (e) {
    COUNTERS.forEach((id) => ($(id).textContent = "–"));
  }
}

async function loadFacets() {
  loadCounts();
  try {
    const { data } = await api("public_signals?select=themes,countries,added_by,source_group,horizon");
    const countries = new Set(), topics = new Set(), banks = new Set(), horizons = new Set();
    for (const r of data) {
      (r.countries || []).forEach((x) => x && countries.add(x));
      (r.themes || []).forEach((x) => x && topics.add(x));
      if (r.source_group === "bank" && r.added_by) banks.add(r.added_by);
      if (r.horizon) horizons.add(r.horizon);
    }
    const byName = (a, b) => a.localeCompare(b);
    fillSelect("f-topic", [...topics].sort(byName), (x) => x);
    fillSelect("f-country", [...countries].sort(byName), (x) => x);
    fillSelect("f-bank", [...banks].sort(byName), (x) => x);
    fillSelect("f-horizon", Object.keys(HORIZONS).filter((k) => horizons.has(k)), (k) => HORIZONS[k]);
  } catch (e) {
    // filters stay at their defaults if the tags can't load
  }
}

function fillSelect(id, values, label) {
  const sel = $(id);
  for (const v of values) sel.append(new Option(label(v), v));
}

// ---------- render ----------
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const flaggedText = (n) => `Flagged by ${n} ${n === 1 ? "person" : "people"}`;
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
}
// One label per signal: AI, Signal bank, Unverified (added by a person, not checked yet) or Independent (checked).
function tagEl(label) {
  if (!label) return null;
  return el("span", { class: `tag${label === "Unverified" ? " unverified" : ""}`, text: label });
}
function chips(list) {
  const ul = el("ul", { class: "chips" });
  (list || []).forEach((x) => ul.append(el("li", { text: x })));
  return ul;
}

function render() {
  const gallery = $("gallery"), body = $("table-body");
  gallery.replaceChildren();
  body.replaceChildren();
  const shown = state.rows.length;
  let line = state.total
    ? `Showing ${shown} of ${state.total} signal${state.total === 1 ? "" : "s"}`
    : "No signals match. Try other words or clear the filters.";
  const sr = state.search;
  if (sr && sr.meaningCount) {
    line += sr.wordCount
      ? `. ${sr.wordCount} ${sr.wordCount === 1 ? "uses" : "use"} your words; the rest are close in meaning.`
      : ". None use your exact words; these are close in meaning.";
  }
  $("result-line").textContent = line;
  for (const r of state.rows) {
    const card = el("button", { type: "button", class: "card", "data-id": r.id }, tagEl(r.label), chips(r.keywords), el("p", { text: r.what || "" }),
      r.strength ? el("span", { class: "strength", text: `Strength: ${cap(r.strength)}` }) : null,
      r.flag_count > 0 ? el("span", { class: "flagged", text: flaggedText(r.flag_count) }) : null);
    card.addEventListener("click", () => openPanel(r.id));
    gallery.append(card);

    const tr = el("tr", { tabindex: "0", "data-id": r.id },
      el("td", { class: "desc" }, r.what || "", el("br"), tagEl(r.label), r.flag_count > 0 ? el("span", { class: "flagged", text: flaggedText(r.flag_count) }) : null),
      el("td", {}, chips(r.keywords)),
      el("td", { text: (r.themes || []).join(", ") }),
      el("td", { text: ((r.countries || []).length ? r.countries : r.regions || []).join(", ") }),
      el("td", { text: r.strength ? cap(r.strength) : "" }));
    tr.addEventListener("click", () => openPanel(r.id));
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPanel(r.id); } });
    body.append(tr);
  }
  $("load-more").hidden = shown >= state.total;
}

function setView(view) {
  state.view = view;
  document.querySelectorAll(".view-switch button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
  $("gallery").hidden = view !== "gallery";
  $("table-wrap").hidden = view !== "table";
}

// ---------- side panel ----------
function signalLink(id) {
  return `${location.origin}${location.pathname}?signal=${id}`;
}
function setUrl(id) {
  const url = id ? `?signal=${id}` : location.pathname;
  history.replaceState(null, "", url);
}
function safeUrl(u) {
  try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch { return null; }
}

async function openPanel(id) {
  if (!UUID.test(id)) return;
  state.openId = id;
  const panel = $("panel"), body = $("panel-body");
  body.replaceChildren(el("p", { class: "muted", text: "Loading…" }));
  panel.classList.add("open");
  panel.setAttribute("aria-hidden", "false");
  $("scrim").hidden = false;
  setUrl(id);
  panel.focus();

  try {
    const { data } = await api(`public_signals?id=eq.${id}&select=*`);
    if (state.openId !== id) return;
    const s = data[0];
    if (!s) { body.replaceChildren(el("p", { class: "muted", text: "This signal isn't available." })); return; }
    const src = safeUrl(s.source_url);
    const meta = el("dl", { class: "meta" });
    const row = (k, v) => { if (v) meta.append(el("dt", { text: k }), el("dd", {}, v)); };
    row("Source", src ? el("a", { href: src, target: "_blank", rel: "noopener noreferrer", text: new URL(src).hostname }) : null);
    row("Label", tagEl(s.label));
    row("Added by", s.added_by || "Anonymous");
    row("Added on", s.created_at ? new Date(s.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null);
    row("Horizon", HORIZONS[s.horizon] || null);
    row("Strength", s.strength ? cap(s.strength) : null);
    row("Topics", (s.themes || []).join(", ") || null);
    row("Countries", (s.countries || []).join(", ") || null);
    row("Regions", (s.regions || []).join(", ") || null);
    row("Places", (s.places || []).join(", ") || null);

    const futuresBox = el("div", {}, el("p", { class: "muted", text: "Loading…" }));
    const similarBox = el("div", {}, el("p", { class: "muted", text: "Loading…" }));
    const flagBox = flagSection(s);
    body.replaceChildren(
      el("h2", { id: "p-title", text: s.title || "Signal" }),
      el("h3", { text: "What's happening" }), el("p", { text: s.what || "" }),
      s.why ? el("h3", { text: "Why it matters" }) : null, s.why ? el("p", { text: s.why }) : null,
      meta,
      s.keywords?.length ? el("h3", { text: "Keywords" }) : null, s.keywords?.length ? chips(s.keywords) : null,
      flagBox,
      el("h3", { text: "Possible futures" }), futuresBox, futureSection(id, futuresBox),
      el("h3", { text: "Similar signals" }), similarBox,
    );
    loadFutures(id, futuresBox);
    loadSimilar(id, similarBox);
  } catch (e) {
    if (state.openId === id) body.replaceChildren(el("p", { class: "muted", text: "This signal couldn't load just now." }));
  }
}

// ---------- flag a signal ----------
// Adds a private row to signal_flags. The public key can add flags but never read them;
// the page only sees how many flags each signal has.
const FLAG_REASONS = [
  ["misrepresents_community", "It misrepresents my community"],
  ["not_accurate", "It isn't accurate"],
  ["private_or_harmful", "It shares private or harmful details"],
  ["other", "Something else"],
];
function flagSection(s) {
  const id = s.id;
  let count = Number(s.flag_count) || 0;
  const countEl = el("span", { class: "flagged" }, count > 0 ? flaggedText(count) : null);
  const toggle = el("button", { type: "button", class: "link", "aria-expanded": "false", "aria-controls": `flag-form-${id}`, text: "Flag this signal" });

  const reasons = el("fieldset", { class: "flag-reasons" }, el("legend", { text: "What's wrong?" }));
  for (const [value, label] of FLAG_REASONS) {
    reasons.append(el("label", {}, el("input", { type: "radio", name: "reason", value, required: "" }), " ", label));
  }
  const note = el("p", { class: "form-note", role: "status", "aria-live": "polite" });
  const send = el("button", { type: "submit", class: "btn primary", text: "Send" });
  const cancel = el("button", { type: "button", class: "link", text: "Cancel" });
  const form = el("form", { class: "flag-form", id: `flag-form-${id}`, novalidate: "" },
    reasons,
    el("label", {}, "Tell us more ", el("span", { class: "opt", text: "(optional)" }),
      el("textarea", { name: "details", rows: "4", maxlength: "2000" })),
    el("label", {}, "Email ", el("span", { class: "opt", text: "(optional, if you'd like a reply)" }),
      el("input", { type: "email", name: "email", maxlength: "254", autocomplete: "email" })),
    el("label", { class: "check" }, el("input", { type: "checkbox", name: "is_community_member" }), " I'm part of the community this is about"),
    el("div", { class: "hp", "aria-hidden": "true" },
      el("label", {}, "Leave this empty ", el("input", { type: "text", name: "website", tabindex: "-1", autocomplete: "off" }))),
    el("p", { class: "consent", text: "Only the CommonFutures team and signal verifiers see what you write here, to review this signal. Your email is seen only by the CommonFutures team, to reply to you." }),
    el("div", { class: "flag-actions" }, send, cancel),
    note,
  );
  form.hidden = true;

  const tell = (msg, err) => { note.textContent = msg; note.classList.toggle("err", !!err); };
  const show = (open) => {
    form.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) { tell(""); form.scrollIntoView({ block: "nearest" }); form.querySelector("input[name=reason]").focus(); }
  };
  toggle.addEventListener("click", () => show(form.hidden));
  cancel.addEventListener("click", () => { form.reset(); show(false); toggle.focus(); });

  const thanks = () => {
    form.reset();
    form.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.replaceWith(el("span", { class: "muted", text: "Thank you. We'll review this signal." }));
  };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const val = (k) => String(f.get(k) || "").trim();
    // Bots fill the hidden field; people never see it. Pretend it worked and send nothing.
    if (val("website")) { thanks(); return; }
    const reason = val("reason");
    if (!FLAG_REASONS.some(([v]) => v === reason)) { tell("Please choose what's wrong.", true); return; }
    const email = val("email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { tell("Please enter a valid email address, or leave it empty.", true); return; }
    const body = { signal_id: id, reason, details: val("details") || null, email: email || null, is_community_member: f.get("is_community_member") === "on" };
    send.disabled = true; tell("Sending…");
    try {
      const res = await fetch(`${CONFIG.api}/signal_flags`, {
        method: "POST",
        headers: { apikey: CONFIG.key, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(String(res.status));
      count += 1;
      countEl.textContent = flaggedText(count);
      const row = state.rows.find((r) => r.id === id);
      if (row) { row.flag_count = count; render(); }
      thanks();
    } catch {
      tell(`Sorry, your flag could not be sent. Please try again, or write to ${CONFIG.contactEmail}.`, true);
    } finally { send.disabled = false; }
  });

  return el("div", { class: "flag" }, el("p", { class: "flag-line" }, countEl, toggle), form);
}

const futureItem = (f) => el("li", {},
  el("div", { class: "kind", text: KINDS[f.kind] || "Idea" }),
  el("p", { text: f.story || "" }),
  el("div", { class: "by", text: `By ${f.added_by || "Anonymous"}` }));

async function loadFutures(id, box) {
  try {
    const { data } = await api(`public_futures?signal_id=eq.${id}&select=kind,story,added_by,created_at&order=created_at.asc`);
    if (state.openId !== id) return;
    if (!data.length) { box.replaceChildren(el("p", { class: "muted", text: "No possible futures yet." })); return; }
    const ul = el("ul", { class: "futures" });
    for (const f of data) ul.append(futureItem(f));
    box.replaceChildren(ul);
  } catch (e) { if (state.openId === id) box.replaceChildren(el("p", { class: "muted", text: "Couldn't load possible futures." })); }
}

// ---------- remember the contributor on this device ----------
// After a first contribution, the email and name stay in this browser only (localStorage) and fill
// both forms next time. "Not you? Change" forgets them. Nothing here is sent anywhere else.
const ME_KEY = "cf_contributor";
const meForms = new Set();
function loadMe() {
  try {
    const m = JSON.parse(localStorage.getItem(ME_KEY) || "null");
    return m && typeof m.email === "string" && m.email ? { email: m.email, name: typeof m.name === "string" ? m.name : "" } : null;
  } catch { return null; }
}
function saveMe(email, name) {
  if (!email) return;
  try { localStorage.setItem(ME_KEY, JSON.stringify({ email, name: name || "" })); } catch { /* private mode: nothing kept */ }
}
function forgetMe() {
  try { localStorage.removeItem(ME_KEY); } catch { /* nothing kept */ }
  for (const form of [...meForms]) {
    if (!form.isConnected) { meForms.delete(form); continue; }
    form.elements.email.value = ""; form.elements.name.value = "";
    const line = form.querySelector(".me-line"); if (line) line.hidden = true;
  }
}
// Fills a form's email and name from this device, with a "Not you? Change" link above them.
function fillMe(form) {
  meForms.add(form);
  let line = form.querySelector(".me-line");
  if (!line) {
    const change = el("button", { type: "button", class: "link", text: "Not you? Change" });
    change.addEventListener("click", () => { forgetMe(); form.elements.email.focus(); });
    line = el("p", { class: "me-line" }, "We filled in your details from last time. ", change);
    const first = form.elements.email.closest("label");
    first.before(line);
  }
  const me = loadMe();
  line.hidden = !me;
  if (!me) return;
  form.elements.email.value = me.email;
  form.elements.name.value = me.name;
}

// ---------- imagine a possible future ----------
// Adds a future through the add_possible_future function in Supabase. It goes public at once,
// unless the database's word check holds it back as obscene or hateful.
const FUTURE_ERRORS = {
  too_short: "Please write a little more.",
  too_long: "Please keep it under 1,000 characters.",
  name_too_long: "Please keep your name under 80 characters.",
  bad_email: "Please check your email address.",
  too_many_person: "You've added several futures in the last hour. Please try again a little later.",
  duplicate: "This future is already on this signal.",
  too_many: "Many futures were added to this signal just now. Please try again later.",
  no_signal: "This signal isn't available.",
};
function futureSection(id, listBox) {
  const toggle = el("button", { type: "button", class: "btn", "aria-expanded": "false", "aria-controls": `future-form-${id}`, text: "Imagine a possible future" });
  const note = el("p", { class: "form-note", role: "status", "aria-live": "polite" });
  const send = el("button", { type: "submit", class: "btn primary", text: "Add" });
  const cancel = el("button", { type: "button", class: "link", text: "Cancel" });
  const form = el("form", { class: "flag-form future-form", id: `future-form-${id}`, novalidate: "" },
    el("label", {}, "If this change keeps going, what could the world look like?",
      el("textarea", { name: "story", rows: "4", maxlength: "1000", required: "" })),
    el("label", {}, "Your name ", el("span", { class: "opt", text: "(optional, leave empty to show as Anonymous)" }),
      el("input", { type: "text", name: "name", maxlength: "80", autocomplete: "name" })),
    el("label", {}, "Your email ", el("span", { class: "opt", text: "(optional, links this future to your other contributions)" }),
      el("input", { type: "email", name: "email", maxlength: "254", autocomplete: "email" })),
    el("div", { class: "hp", "aria-hidden": "true" },
      el("label", {}, "Leave this empty ", el("input", { type: "text", name: "website", tabindex: "-1", autocomplete: "off" }))),
    el("p", { class: "consent", text: "Possible futures are imagined by the community and are not checked. Yours shows on this signal straight away. Your email stays private and is never shown." }),
    el("div", { class: "flag-actions" }, send, cancel),
    note,
  );
  form.hidden = true;

  const tell = (msg, err) => { note.textContent = msg; note.classList.toggle("err", !!err); };
  const show = (open) => {
    form.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) { fillMe(form); tell(""); form.scrollIntoView({ block: "nearest" }); form.querySelector("textarea").focus(); }
  };
  toggle.addEventListener("click", () => show(form.hidden));
  cancel.addEventListener("click", () => { form.reset(); show(false); toggle.focus(); });

  const done = (msg) => { form.reset(); show(false); tell(""); after.textContent = msg; };
  const after = el("p", { class: "muted", role: "status", "aria-live": "polite" });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const val = (k) => String(f.get(k) || "").trim();
    // Bots fill the hidden field; people never see it. Pretend it worked and send nothing.
    if (val("website")) { done("Thank you. Your future is added."); return; }
    const story = val("story");
    if (story.length < 5) { tell(FUTURE_ERRORS.too_short, true); return; }
    const name = val("name");
    const email = val("email").toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { tell(FUTURE_ERRORS.bad_email, true); return; }
    send.disabled = true; tell("Adding…");
    try {
      const res = await fetch(`${CONFIG.api}/rpc/add_possible_future`, {
        method: "POST",
        headers: { apikey: CONFIG.key, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(email ? { signal: id, story, name: name || null, email } : { signal: id, story, name: name || null }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        const known = FUTURE_ERRORS[out?.message];
        tell(known || `Sorry, your future could not be added. Please try again, or write to ${CONFIG.contactEmail}.`, true);
        return;
      }
      if (email) saveMe(email, name);
      if (out?.status === "approved") {
        let ul = listBox.querySelector("ul.futures");
        if (!ul) { ul = el("ul", { class: "futures" }); listBox.replaceChildren(ul); }
        ul.append(futureItem({ kind: null, story, added_by: name || "Anonymous" }));
        done("Thank you. Your future is added.");
      } else {
        done("Thank you. This future can't be shown because it has words we don't publish.");
      }
    } catch {
      tell(`Sorry, your future could not be added. Please try again, or write to ${CONFIG.contactEmail}.`, true);
    } finally { send.disabled = false; }
  });

  return el("div", { class: "future-add" }, toggle, form, after);
}

async function loadSimilar(id, box) {
  try {
    const { data } = await api("rpc/similar_signals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signal: id, how_many: 5 }),
    });
    if (state.openId !== id) return;
    if (!data.length) { box.replaceChildren(el("p", { class: "muted", text: "No similar signals yet." })); return; }
    const ol = el("ul", { class: "similar" });
    for (const s of data) {
      const a = el("a", { href: `?signal=${s.id}`, text: s.title || "Untitled signal" });
      a.addEventListener("click", (e) => { e.preventDefault(); openPanel(s.id); });
      ol.append(el("li", {}, a));
    }
    box.replaceChildren(ol);
  } catch (e) { if (state.openId === id) box.replaceChildren(el("p", { class: "muted", text: "Couldn't load similar signals." })); }
}

function closePanel() {
  state.openId = null;
  const panel = $("panel");
  panel.classList.remove("open");
  panel.setAttribute("aria-hidden", "true");
  $("scrim").hidden = true;
  setUrl(null);
}

async function copyLink() {
  if (!state.openId) return;
  const link = signalLink(state.openId);
  const btn = $("p-copy");
  try { await navigator.clipboard.writeText(link); btn.textContent = "Link copied"; }
  catch { window.prompt("Copy this link:", link); }
  setTimeout(() => (btn.textContent = "Copy link"), 1800);
}

// ---------- page setup ----------
function setupLinks() {
  for (const id of ["add-signal", "add-signal-2"]) {
    if (CONFIG.botUrl && $(id)) { $(id).href = CONFIG.botUrl; $(id).target = "_blank"; $(id).rel = "noopener"; }
  }
  if (CONFIG.contactEmail) $("mail").href = `mailto:${CONFIG.contactEmail}?subject=${encodeURIComponent("CommonFutures")}`;
}

// Copy buttons for the signals file link and the connector address.
async function copyText(codeId, btnId) {
  const text = $(codeId).textContent.trim();
  const btn = $(btnId);
  try { await navigator.clipboard.writeText(text); btn.textContent = "Copied"; }
  catch { window.prompt("Copy this link:", text); }
  setTimeout(() => (btn.textContent = "Copy"), 1800);
}

// ---------- phone menu and About toggle ----------
function setupMenu() {
  const btn = $("menu-btn"), top = btn.closest(".top");
  const set = (open) => { top.classList.toggle("menu-open", open); btn.setAttribute("aria-expanded", String(open)); };
  btn.addEventListener("click", () => set(btn.getAttribute("aria-expanded") !== "true"));
  $("main-nav").addEventListener("click", (e) => { if (e.target.closest("a")) set(false); });
  document.addEventListener("click", (e) => { if (!top.contains(e.target)) set(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && top.classList.contains("menu-open")) { set(false); btn.focus(); } });
}

function setAbout(open) {
  const btn = $("why-toggle");
  $("why-body").hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
  btn.textContent = open ? "Read less" : "Read more";
  $("why").classList.toggle("open", open);
}
function setupAbout() {
  $("why-toggle").addEventListener("click", () => setAbout($("why-toggle").getAttribute("aria-expanded") !== "true"));
  // Any link to #why (the nav's About link included) opens the section.
  document.addEventListener("click", (e) => { if (e.target.closest('a[href="#why"]')) setAbout(true); });
  window.addEventListener("hashchange", () => { if (location.hash === "#why") setAbout(true); });
  if (location.hash === "#why") { setAbout(true); $("why").scrollIntoView(); }
}

// ---------- verifier card: the button opens the sign-up form in place ----------
function openVerify() {
  $("verify-form").hidden = false;
  $("verify-open").hidden = true;
  $("verify-open").setAttribute("aria-expanded", "true");
}
function setupVerifyCard() {
  $("verify-open").addEventListener("click", () => { openVerify(); $("verify-form").querySelector("input").focus(); });
  document.addEventListener("click", (e) => { if (e.target.closest('a[href="#verify"]')) openVerify(); });
  window.addEventListener("hashchange", () => { if (location.hash === "#verify") openVerify(); });
  if (location.hash === "#verify") { openVerify(); $("verify").scrollIntoView(); }
}

// ---------- signal verifier sign-up ----------
// Adds a private row to verifier_applications. The public key can add rows but never read them.
const LINKEDIN = /^(https?:\/\/)?([a-z0-9-]+\.)?linkedin\.com\//i;
function setupVerifyForm() {
  const form = $("verify-form");
  if (!form) return;
  const note = $("verify-note"), btn = $("verify-submit");
  const tell = (msg, err) => { note.textContent = msg; note.classList.toggle("err", !!err); };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const val = (k) => String(f.get(k) || "").trim();
    // Bots fill the hidden field; people never see it. Pretend it worked and send nothing.
    if (val("website")) { form.reset(); tell("Thank you. We have your application and will be in touch by email."); return; }
    const email = val("email"), linkedin = val("linkedin_url");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { tell("Please enter a valid email address.", true); return; }
    if (!LINKEDIN.test(linkedin)) { tell("Please enter a LinkedIn profile link, for example https://www.linkedin.com/in/your-name", true); return; }
    const body = { email, linkedin_url: linkedin, name: val("name") || null, why_interested: val("why_interested") || null };
    btn.disabled = true; tell("Sending…");
    try {
      const res = await fetch(`${CONFIG.api}/verifier_applications`, {
        method: "POST",
        headers: { apikey: CONFIG.key, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(body),
      });
      if (res.ok) { form.reset(); tell("Thank you. We have your application and will be in touch by email."); }
      else if (res.status === 409) { tell("We already have an application from this email. We will be in touch."); }
      else { tell(`Sorry, your application could not be sent. Please try again, or write to ${CONFIG.contactEmail}.`, true); }
    } catch {
      tell(`Sorry, your application could not be sent. Please try again, or write to ${CONFIG.contactEmail}.`, true);
    } finally { btn.disabled = false; }
  });
}

// ---------- add a signal ----------
// Adds a signal through the add_signal function in Supabase. It goes public at once, marked Unverified,
// unless the database's word check holds it back as obscene or hateful. The email is stored privately.
const SIGNAL_ERRORS = {
  what_too_short: "Please say a little more about what's happening.",
  what_too_long: "Please keep what's happening under 1,000 characters.",
  why_too_short: "Please say a little more about why it matters.",
  why_too_long: "Please keep why it matters under 1,000 characters.",
  name_too_long: "Please keep your name under 80 characters.",
  note_too_long: "Please keep the note on where it came from under 500 characters.",
  bad_email: "Please enter a valid email address.",
  bad_link: "Please enter a full link that starts with https://",
  no_source: "Please add a link, or choose that you saw or heard it yourself.",
  duplicate: "This signal is already in the library. Thank you!",
  too_many: "You've added several signals in the last hour. Please try again a little later.",
  busy: "Many signals were added just now. Please try again in a while.",
};
function setupSignalForm() {
  const form = $("signal-form");
  if (!form) return;
  const note = $("signal-note"), btn = $("signal-submit");
  const tell = (msg, err) => { note.replaceChildren(msg); note.classList.toggle("err", !!err); };
  const pickSource = () => {
    const own = form.querySelector('input[name="source_kind"]:checked')?.value === "own";
    $("sf-link-row").hidden = own;
    $("sf-note-row").hidden = !own;
  };
  form.querySelectorAll('input[name="source_kind"]').forEach((r) => r.addEventListener("change", pickSource));
  pickSource();
  fillMe(form);
  const fail = () => tell(`Sorry, your signal could not be added. Please try again, or write to ${CONFIG.contactEmail}.`, true);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const val = (k) => String(f.get(k) || "").trim();
    // Bots fill the hidden field; people never see it. Pretend it worked and send nothing.
    if (val("website")) { form.reset(); pickSource(); fillMe(form); tell("Thank you. Your signal is added."); return; }
    const own = val("source_kind") === "own";
    const body = {
      what: val("what"), why: val("why"),
      source_url: own ? null : val("source_url") || null,
      own_observation: own,
      source_note: own ? val("source_note") || null : null,
      email: val("email"), name: val("name") || null,
    };
    if (body.what.length < 5) { tell(SIGNAL_ERRORS.what_too_short, true); return; }
    if (body.why.length < 5) { tell(SIGNAL_ERRORS.why_too_short, true); return; }
    if (!own && !body.source_url) { tell(SIGNAL_ERRORS.no_source, true); return; }
    if (!own && !safeUrl(body.source_url)) { tell(SIGNAL_ERRORS.bad_link, true); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) { tell(SIGNAL_ERRORS.bad_email, true); return; }
    btn.disabled = true; tell("Adding…");
    try {
      const res = await fetch(`${CONFIG.api}/rpc/add_signal`, {
        method: "POST",
        headers: { apikey: CONFIG.key, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { const known = SIGNAL_ERRORS[out?.message]; known ? tell(known, true) : fail(); return; }
      saveMe(body.email.toLowerCase(), body.name || "");
      form.reset(); pickSource(); fillMe(form);
      if (out?.status === "approved" && UUID.test(out?.id || "")) {
        const see = el("a", { href: `?signal=${out.id}`, text: "See your signal" });
        see.addEventListener("click", (ev) => { ev.preventDefault(); openPanel(out.id); });
        tell(el("span", {}, "Thank you. Your signal is now live, marked Unverified until a verifier checks it. ", see));
        loadSignals(true);
        loadCounts();
      } else if (out?.lane === "waits_for_you") {
        tell("Thank you. Your signal can't be shown yet because it has words we don't publish. Our team will look at it.");
      } else {
        tell("Thank you. We'll do a quick check, and your signal will appear on CommonFutures within a day, marked Unverified until a verifier checks it.");
      }
    } catch { fail(); } finally { btn.disabled = false; }
  });
}

// Phones: the dropdown filters sit behind a Filters button that shows how many are on.
const FILTER_IDS = ["f-topic", "f-country", "f-bank", "f-horizon"];
function updateFilterCount() {
  const n = FILTER_IDS.filter((id) => $(id).value).length;
  const b = $("f-toggle");
  b.textContent = n ? `Filters (${n})` : "Filters";
  b.classList.toggle("on", n > 0);
}
function setupFilterToggle() {
  // The button ships hidden so it never shows without this script; the phone styles decide when it is visible.
  $("f-toggle").hidden = false;
  $("f-toggle").addEventListener("click", () => {
    const open = $("filters").classList.toggle("open");
    $("f-toggle").setAttribute("aria-expanded", String(open));
  });
}

function init() {
  setupLinks();
  setupSignalForm();
  setupMenu();
  setupAbout();
  setupVerifyForm();
  setupVerifyCard();
  document.querySelectorAll(".view-switch button").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  let t;
  $("f-q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => loadSignals(true), 350); });
  setupFilterToggle();
  FILTER_IDS.forEach((id) => $(id).addEventListener("change", () => { updateFilterCount(); loadSignals(true); }));
  $("f-clear").addEventListener("click", () => { $("filters").reset(); updateFilterCount(); loadSignals(true); });
  $("load-more").addEventListener("click", () => loadSignals(false));
  $("p-close").addEventListener("click", closePanel);
  $("scrim").addEventListener("click", closePanel);
  $("p-copy").addEventListener("click", copyLink);
  $("ai-copy").addEventListener("click", () => copyText("ai-link", "ai-copy"));
  $("mcp-copy").addEventListener("click", () => copyText("mcp-link", "mcp-copy"));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.openId) closePanel(); });

  loadFacets();
  loadSignals(true);
  const wanted = new URLSearchParams(location.search).get("signal");
  if (wanted && UUID.test(wanted)) openPanel(wanted);
}

init();
