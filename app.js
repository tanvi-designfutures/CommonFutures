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

const LAYERS = {
  fact_about_now: "Fact about now",
  signal_of_change: "Signal of change",
  trend: "Trend",
  forecast: "Forecast",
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
const state = { view: "gallery", rows: [], total: 0, offset: 0, loading: false, request: 0, openId: null };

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

function listQuery(offset) {
  const p = new URLSearchParams();
  p.set("select", "id,what,keywords,domains,places,strength");
  p.set("order", "created_at.desc");
  p.set("limit", CONFIG.pageSize);
  p.set("offset", offset);
  const topic = $("f-topic").value, place = $("f-place").value, layer = $("f-layer").value, horizon = $("f-horizon").value;
  if (topic) p.set("domains", `cs.${arrLit(topic)}`);
  if (place) p.set("places", `cs.${arrLit(place)}`);
  if (layer) p.set("layer", `eq.${layer}`);
  if (horizon) p.set("horizon", `eq.${horizon}`);
  const q = cleanTerm($("f-q").value);
  if (q) {
    const like = `*${q}*`;
    const parts = [`title.ilike.${like}`, `what.ilike.${like}`, `why.ilike.${like}`];
    if (!q.includes(" ")) parts.push(`keywords.cs.{${q}}`);
    p.set("or", `(${parts.join(",")})`);
  }
  return `public_signals?${p.toString().replace(/\+/g, "%20")}`;
}

async function loadSignals(reset) {
  const my = ++state.request;
  if (reset) { state.offset = 0; state.rows = []; }
  state.loading = true;
  $("load-more").disabled = true;
  if (reset) $("result-line").textContent = "Loading signals…";
  try {
    const { data, range } = await api(listQuery(state.offset), { headers: { Prefer: "count=exact" } });
    if (my !== state.request) return; // a newer search has started
    state.total = range ? Number(range.split("/")[1]) || 0 : data.length;
    state.rows = state.rows.concat(data);
    state.offset += data.length;
    render();
  } catch (e) {
    if (my === state.request) $("result-line").textContent = "Signals couldn't load just now. Please try again later.";
  } finally {
    if (my === state.request) { state.loading = false; $("load-more").disabled = false; }
  }
}

// Counts and filter choices, from a light read of the tags of every approved signal.
async function loadFacets() {
  try {
    const { data } = await api("public_signals?select=places,domains,added_by,layer,horizon");
    const places = new Set(), topics = new Set(), sources = new Set(), layers = new Set(), horizons = new Set();
    for (const r of data) {
      (r.places || []).forEach((x) => x && places.add(x));
      (r.domains || []).forEach((x) => x && topics.add(x));
      if (r.added_by) sources.add(r.added_by.replace(/\s*\(via [^)]*\)\s*$/i, "").trim().toLowerCase());
      if (r.layer) layers.add(r.layer);
      if (r.horizon) horizons.add(r.horizon);
    }
    $("c-signals").textContent = data.length;
    $("c-sources").textContent = sources.size;
    $("c-places").textContent = places.size;
    $("c-topics").textContent = topics.size;
    fillSelect("f-topic", [...topics].sort(), cap);
    fillSelect("f-place", [...places].sort(), (x) => x);
    fillSelect("f-layer", Object.keys(LAYERS).filter((k) => layers.has(k)), (k) => LAYERS[k]);
    fillSelect("f-horizon", Object.keys(HORIZONS).filter((k) => horizons.has(k)), (k) => HORIZONS[k]);
  } catch (e) {
    ["c-signals", "c-sources", "c-places", "c-topics"].forEach((id) => ($(id).textContent = "–"));
  }
}

function fillSelect(id, values, label) {
  const sel = $(id);
  for (const v of values) sel.append(new Option(label(v), v));
}

// ---------- render ----------
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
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
  $("result-line").textContent = state.total
    ? `Showing ${shown} of ${state.total} signal${state.total === 1 ? "" : "s"}`
    : "No signals match. Try other words or clear the filters.";
  for (const r of state.rows) {
    const card = el("button", { type: "button", class: "card", "data-id": r.id }, chips(r.keywords), el("p", { text: r.what || "" }),
      r.strength ? el("span", { class: "strength", text: `Strength: ${cap(r.strength)}` }) : null);
    card.addEventListener("click", () => openPanel(r.id));
    gallery.append(card);

    const tr = el("tr", { tabindex: "0", "data-id": r.id },
      el("td", { class: "desc", text: r.what || "" }),
      el("td", {}, chips(r.keywords)),
      el("td", { text: (r.domains || []).map(cap).join(", ") }),
      el("td", { text: (r.places || []).join(", ") }),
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
    row("Added by", s.added_by || "Anonymous");
    row("Added on", s.created_at ? new Date(s.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null);
    row("Layer", LAYERS[s.layer] || null);
    row("Horizon", HORIZONS[s.horizon] || null);
    row("Strength", s.strength ? cap(s.strength) : null);
    row("Places", (s.places || []).join(", ") || null);
    row("Topics", (s.domains || []).map(cap).join(", ") || null);

    const futuresBox = el("div", {}, el("p", { class: "muted", text: "Loading…" }));
    const similarBox = el("div", {}, el("p", { class: "muted", text: "Loading…" }));
    body.replaceChildren(
      el("h2", { id: "p-title", text: s.title || "Signal" }),
      el("h3", { text: "What's happening" }), el("p", { text: s.what || "" }),
      s.why ? el("h3", { text: "Why it matters" }) : null, s.why ? el("p", { text: s.why }) : null,
      meta,
      s.keywords?.length ? el("h3", { text: "Keywords" }) : null, s.keywords?.length ? chips(s.keywords) : null,
      el("h3", { text: "Possible futures" }), futuresBox,
      el("h3", { text: "Similar signals" }), similarBox,
    );
    loadFutures(id, futuresBox);
    loadSimilar(id, similarBox);
  } catch (e) {
    if (state.openId === id) body.replaceChildren(el("p", { class: "muted", text: "This signal couldn't load just now." }));
  }
}

async function loadFutures(id, box) {
  try {
    const { data } = await api(`public_futures?signal_id=eq.${id}&select=kind,story,added_by,created_at&order=created_at.asc`);
    if (state.openId !== id) return;
    if (!data.length) { box.replaceChildren(el("p", { class: "muted", text: "No possible futures yet. You can imagine one on Telegram with /futures." })); return; }
    const ul = el("ul", { class: "futures" });
    for (const f of data) ul.append(el("li", {},
      el("div", { class: "kind", text: KINDS[f.kind] || "Idea" }),
      el("p", { text: f.story || "" }),
      el("div", { class: "by", text: `By ${f.added_by || "Anonymous"}` })));
    box.replaceChildren(ul);
  } catch (e) { if (state.openId === id) box.replaceChildren(el("p", { class: "muted", text: "Couldn't load possible futures." })); }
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
    if (CONFIG.botUrl) { $(id).href = CONFIG.botUrl; $(id).target = "_blank"; $(id).rel = "noopener"; }
  }
  if (CONFIG.contactEmail) $("mail").href = `mailto:${CONFIG.contactEmail}?subject=${encodeURIComponent("CommonFutures")}`;

  const base = CONFIG.api;
  $("ai-signals").textContent = `${base}/public_signals`;
  $("ai-futures").textContent = `${base}/public_futures`;
  $("ai-key").textContent = CONFIG.key;
  $("ai-ex1").textContent = `curl "${base}/public_signals?select=*&order=created_at.desc&limit=20" \\\n  -H "apikey: ${CONFIG.key}"`;
  $("ai-ex2").textContent = `curl "${base}/public_signals?select=*&or=(what.ilike.*work*,why.ilike.*work*,title.ilike.*work*)" \\\n  -H "apikey: ${CONFIG.key}"`;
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

function init() {
  setupLinks();
  setupVerifyForm();
  document.querySelectorAll(".view-switch button").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  let t;
  $("f-q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => loadSignals(true), 350); });
  ["f-topic", "f-place", "f-layer", "f-horizon"].forEach((id) => $(id).addEventListener("change", () => loadSignals(true)));
  $("f-clear").addEventListener("click", () => { $("filters").reset(); loadSignals(true); });
  $("load-more").addEventListener("click", () => loadSignals(false));
  $("p-close").addEventListener("click", closePanel);
  $("scrim").addEventListener("click", closePanel);
  $("p-copy").addEventListener("click", copyLink);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.openId) closePanel(); });

  loadFacets();
  loadSignals(true);
  const wanted = new URLSearchParams(location.search).get("signal");
  if (wanted && UUID.test(wanted)) openPanel(wanted);
}

init();
