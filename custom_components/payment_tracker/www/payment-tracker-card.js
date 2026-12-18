/*
 * Payment Tracker Card for Home Assistant
 * Payment calendar: add payments to days, colour tags (Klarna, PayPal...), installments,
 * monthly timeline with search.
 *
 * Usage (the card is loaded automatically by the payment_tracker integration):
 *   type: custom:payment-tracker-card
 *   title: Payment Calendar     # optional
 *   currency: EUR               # optional, defaults to the integration's currency
 *   locale: en-GB               # optional
 */

const ptcPad = (n) => String(n).padStart(2, "0");
const ptcDateStr = (y, m, d) => `${y}-${ptcPad(m)}-${ptcPad(d)}`;
const ptcEsc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ptcSafeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : "#888888");
const ptcTextOn = (hex) => {
  const n = parseInt(ptcSafeColor(hex).slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#000" : "#fff";
};

// Accepts "12,50", "12.50", "1.234,56", "1,234.56" -> number (NaN if invalid).
function ptcParseAmount(raw) {
  let v = String(raw == null ? "" : raw).trim().replace(/\s/g, "");
  if (!v) return NaN;
  const lc = v.lastIndexOf(","), ld = v.lastIndexOf(".");
  if (lc > -1 && ld > -1) {
    v = lc > ld ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  } else if (lc > -1) {
    v = v.replace(",", ".");
  }
  return /^\d+(\.\d+)?$/.test(v) ? parseFloat(v) : NaN;
}

// Link check: "" if empty, null if invalid, otherwise full http(s) URL.
function ptcNormUrl(raw) {
  const v = String(raw || "").trim();
  if (!v) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : "https://" + v;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch (e) { return null; }
}
const ptcHost = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return u; } };

// Link as HTML. The URL is re-checked here, where it is rendered, so only http(s) ever becomes an href.
function ptcLinkHtml(raw) {
  const u = ptcNormUrl(raw);
  return u ? `<a class="lnk" href="${ptcEsc(u)}" target="_blank" rel="noopener noreferrer">🔗 ${ptcEsc(ptcHost(u))}</a>` : "";
}

const ptcInt = (v) => (Number.isInteger(v) ? v : 0);
const ptcDate = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

// Defence in depth: whatever the server returns is rebuilt field by field before anything is rendered.
function ptcCleanData(raw) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (typeof v === "string" ? v : "");
  const tags = arr(raw && raw.tags)
    .filter((t) => t && typeof t.id === "string")
    .map((t) => ({ id: t.id, name: str(t.name) || "?", color: ptcSafeColor(t.color) }));
  const entries = [];
  for (const e of arr(raw && raw.entries)) {
    if (!e || typeof e.id !== "string" || typeof e.amount !== "number" || !Number.isFinite(e.amount)) continue;
    const date = ptcDate(e.date);
    if (!date) continue;
    entries.push({
      id: e.id, date, name: str(e.name), tag: str(e.tag), amount: e.amount,
      link: ptcNormUrl(e.link) || "", note: str(e.note),
      group: typeof e.group === "string" ? e.group : null, idx: ptcInt(e.idx) || 1, total: ptcInt(e.total) || 1,
    });
  }
  const notes = arr(raw && raw.notes)
    .filter((n) => n && typeof n.id === "string")
    .map((n) => ({ id: n.id, text: str(n.text), done: n.done === true }));
  return { tags, entries, notes };
}

// Readable text for a failed websocket call.
function ptcErrMsg(e) {
  if (e && typeof e.message === "string" && e.message) return e.message;
  if (typeof e === "string" && e) return e;
  return "Could not reach Home Assistant. Check your connection and try again.";
}

// 'YYYY-MM-DD' + n months; clamps to the last day of the month (31 -> 30/28).
function ptcAddMonths(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(y, m - 1 + n, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  return ptcDateStr(t.getFullYear(), t.getMonth() + 1, Math.min(d, last));
}

// Day cell background: one horizontal band per tag, height proportional to the amount (biggest on top).
function ptcBands(list, tagColor) {
  const sums = new Map();
  for (const e of list) {
    const c = ptcSafeColor(tagColor(e.tag));
    sums.set(c, (sums.get(c) || 0) + e.amount);
  }
  const arr = [...sums.entries()].sort((a, b) => b[1] - a[1]);
  const total = arr.reduce((s, [, v]) => s + v, 0) || 1;
  let bg;
  if (arr.length === 1) {
    bg = arr[0][0];
  } else {
    let acc = 0;
    const stops = arr.map(([c, v], i) => {
      const from = (acc / total) * 100;
      acc += v;
      const to = i === arr.length - 1 ? 100 : (acc / total) * 100;
      return `${c} ${from.toFixed(2)}%, ${c} ${to.toFixed(2)}%`;
    });
    bg = `linear-gradient(to bottom, ${stops.join(", ")})`;
  }
  // text colour from the amount-weighted average colour
  let r = 0, g = 0, b = 0;
  for (const [c, v] of arr) {
    const n = parseInt(c.slice(1), 16);
    r += (n >> 16) * v; g += ((n >> 8) & 255) * v; b += (n & 255) * v;
  }
  const avg = "#" + [r, g, b].map((x) => ptcPad(Math.round(x / total).toString(16))).join("");
  const fg = ptcTextOn(avg);
  const sh = fg === "#fff" ? "0 1px 2px rgba(0,0,0,.55)" : "0 1px 2px rgba(255,255,255,.6)";
  return { bg, fg, sh };
}

class PaymentTrackerCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._view = new Date();
    this._view.setDate(1);
    this._day = null; // selected day 'YYYY-MM-DD'
    this._modal = null; // null | 'day' | 'tags'
    this._form = null;
    this._del = null; // entry id waiting for delete confirmation
    this._search = "";
    this._data = { tags: [], entries: [], notes: [] };
    this._loaded = false; // true only after the shared data was read successfully; nothing can be changed before
    this._loading = false;
    this._loadError = null;
    this._error = null; // message of the last failed change
    this._busy = false;
    this._config = {};
    this.shadowRoot.addEventListener("click", (e) => this._onClick(e));
    this.shadowRoot.addEventListener("change", (e) => this._onChange(e));
    this.shadowRoot.addEventListener("input", (e) => this._onInput(e));
    this.shadowRoot.addEventListener("keydown", (e) => this._onKey(e));
  }

  setConfig(config) {
    this._config = { title: "Payment Calendar", storage_key: "payment_tracker_data", ...config };
    this._render();
  }

  set hass(h) {
    const first = !this._hass;
    this._hass = h;
    if (first) this._load();
  }

  getCardSize() { return 8; }
  static getStubConfig() { return {}; }

  // ---------- Storage ----------
  // All data lives on the server (payment_tracker integration, shared by every HA user).
  // The card never sends its whole copy back: every change is one request for one record,
  // and the server pushes every change to all open cards.
  connectedCallback() {
    this._onVis = () => {
      if (document.visibilityState === "visible") { this._refresh(); this._subscribe(); }
    };
    document.addEventListener("visibilitychange", this._onVis);
    if (this._loaded) this._subscribe();
  }
  disconnectedCallback() {
    if (this._onVis) document.removeEventListener("visibilitychange", this._onVis);
    this._unsubscribe();
  }

  _valid(v) { return !!v && Array.isArray(v.entries) && Array.isArray(v.tags); }

  // Take data from the server. Does not redraw while a form, the tag editor or the notes list is open,
  // so nothing the person is typing is lost; the next action redraws with the newest data.
  _setData(raw) {
    if (!this._valid(raw)) return;
    const clean = ptcCleanData(raw);
    if (this._loaded && JSON.stringify(clean) === JSON.stringify(this._data)) return;
    this._data = clean;
    this._loaded = true;
    if (!this._form && this._modal !== "tags" && this._modal !== "notes") this._render();
  }

  async _subscribe() {
    if (this._unsub || this._subscribing || !this._hass || !this.isConnected) return;
    this._subscribing = true;
    try {
      const unsub = await this._hass.connection.subscribeMessage(
        (ev) => this._setData(ev && ev.data), { type: "payment_tracker/subscribe" });
      if (this.isConnected) this._unsub = unsub; else unsub();
    } catch (e) { /* live updates are optional: the card also refreshes whenever the tab becomes visible */ }
    this._subscribing = false;
  }
  _unsubscribe() {
    if (this._unsub) { try { this._unsub(); } catch (e) { /* ignore */ } this._unsub = null; }
  }

  async _load() {
    if (this._loading) return;
    this._loading = true;
    this._loadError = null;
    this._render();
    try {
      const r = await this._hass.callWS({ type: "payment_tracker/get" });
      if (!r || !this._valid(r.data)) throw new Error("Unexpected answer from the Payment Tracker integration.");
      if (r.currency) this._intCurrency = r.currency;
      this._data = ptcCleanData(r.data);
      this._loaded = true;
    } catch (e) {
      this._loaded = false;
      this._loadError = e && e.code === "unknown_command"
        ? "The Payment Tracker integration is not installed or not set up. Add it under Settings → Devices & services."
        : ptcErrMsg(e);
    }
    this._loading = false;
    if (this._loaded) {
      await this._migrateLegacy();
      this._subscribe();
    }
    this._render();
  }

  // Older versions kept the data per user. Copy it into the shared store once; the server only adds
  // records it does not have yet, so this can never overwrite or remove anything.
  async _migrateLegacy() {
    const key = this._config.storage_key;
    try {
      if (localStorage.getItem(key + "_merged") === "1") return;
    } catch (e) { /* ignore */ }
    let legacy = null;
    try {
      const r = await this._hass.callWS({ type: "frontend/get_user_data", key });
      if (r && r.value) legacy = r.value;
    } catch (e) { /* ignore */ }
    if (!legacy) {
      try { legacy = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) { legacy = null; }
    }
    if (!this._valid(legacy) || !legacy.entries.length) return;
    try {
      const r = await this._hass.callWS({ type: "payment_tracker/import", data: legacy });
      if (r && r.data) this._data = ptcCleanData(r.data);
      try { localStorage.setItem(key + "_merged", "1"); } catch (e) { /* ignore */ }
      // Marker so this user's other devices don't import the old data again.
      await this._hass.callWS({ type: "frontend/set_user_data", key, value: { migrated: true } });
    } catch (e) { /* tried again on the next load */ }
  }

  async _refresh() {
    if (!this._hass || !this._loaded) return;
    try {
      const r = await this._hass.callWS({ type: "payment_tracker/get" });
      if (r) this._setData(r.data);
    } catch (e) { /* ignore: the old data stays on screen */ }
  }

  // Send one change to the server. Returns the answer, or null when it failed (the error is shown and
  // nothing changes on screen). Nothing is sent before the data was loaded successfully.
  async _mutate(payload) {
    if (!this._loaded) { this._fail("The payments have not been loaded yet. Reload the page and try again."); return null; }
    if (this._busy) return null;
    this._busy = true;
    try {
      const r = (await this._hass.callWS(payload)) || {};
      this._error = null;
      if (this._valid(r.data)) this._data = ptcCleanData(r.data);
      return r;
    } catch (e) {
      this._fail(ptcErrMsg(e));
      return null;
    } finally {
      this._busy = false;
    }
  }

  // Show an error where the person is looking: inside the open panel, and in the banner on the card.
  _fail(msg) {
    this._error = msg;
    const x = this._q("[data-err]");
    if (x) x.textContent = msg;
    const b = this._q("[data-banner]");
    if (b) { b.textContent = msg; b.hidden = false; }
  }

  // ---------- Helpers ----------
  _locale() { return this._config.locale || "en-GB"; }
  _currency() { return this._config.currency || this._intCurrency || "EUR"; }
  _money(n) {
    try {
      return new Intl.NumberFormat(this._locale(), {
        style: "currency", currency: this._currency(),
        minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2,
      }).format(n);
    } catch (e) { return n.toFixed(2); }
  }
  _tag(id) {
    return this._data.tags.find((t) => t.id === id) || { id, name: "?", color: "#888888" };
  }
  _byDate() {
    const map = {};
    for (const e of this._data.entries) (map[e.date] = map[e.date] || []).push(e);
    return map;
  }
  _todayStr() {
    const t = new Date();
    return ptcDateStr(t.getFullYear(), t.getMonth() + 1, t.getDate());
  }

  // ---------- Render ----------
  _render() {
    if (!this._loaded) {
      this.shadowRoot.innerHTML = `
        <style>${this._css()}</style>
        <ha-card><div class="state">${this._loading || !this._loadError
          ? "Loading payments…"
          : `<div class="banner">${ptcEsc(this._loadError)}</div><button class="primary" data-a="retry">Try again</button>`}
        </div></ha-card>`;
      return;
    }
    const loc = this._locale();
    const y = this._view.getFullYear(), m = this._view.getMonth();
    const offset = (new Date(y, m, 1).getDay() + 6) % 7; // Monday first
    const dim = new Date(y, m + 1, 0).getDate();
    const byDate = this._byDate();
    const todayStr = this._todayStr();
    const monthTitle = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric" }).format(this._view);
    const wd = [];
    for (let i = 0; i < 7; i++) wd.push(new Intl.DateTimeFormat(loc, { weekday: "short" }).format(new Date(2024, 0, 1 + i)));

    let cells = "";
    for (let i = 0; i < offset; i++) cells += `<div class="cell empty"></div>`;
    const perTag = {};
    let monthTotal = 0;
    for (let d = 1; d <= dim; d++) {
      const ds = ptcDateStr(y, m + 1, d);
      const list = byDate[ds] || [];
      const total = list.reduce((s, e) => s + e.amount, 0);
      monthTotal += total;
      for (const e of list) perTag[e.tag] = (perTag[e.tag] || 0) + e.amount;
      let style = "", cls = "";
      if (list.length) {
        const bd = ptcBands(list, (id) => this._tag(id).color);
        style = `style="--bg:${bd.bg};--fg:${bd.fg};--sh:${bd.sh}"`;
        cls = " has";
      }
      cells += `<div class="cell day${ds === todayStr ? " today" : ""}${cls}" ${style} data-a="day" data-d="${ptcEsc(ds)}">
        ${list.length > 1 ? `<span class="cnt">×${list.length}</span>` : ""}
        <span class="n">${d}</span>
        ${list.length ? `<span class="tot">${ptcEsc(this._money(total))}</span>` : ""}
      </div>`;
    }

    const legend = Object.keys(perTag).map((id) => {
      const t = this._tag(id);
      return `<span class="lg"><i style="background:${ptcSafeColor(t.color)}"></i>${ptcEsc(t.name)} <b>${ptcEsc(this._money(perTag[id]))}</b></span>`;
    }).join("");

    const pending = (this._data.notes || []).filter((n) => !n.done).length;
    this.shadowRoot.innerHTML = `
      <style>${this._css()}</style>
      <ha-card>
        <div class="banner" data-banner data-a="dismiss-error" role="alert"${this._error ? "" : " hidden"}>${ptcEsc(this._error || "")}</div>
        <div class="head">
          <button class="ib" data-a="prev" aria-label="Previous month">‹</button>
          <div class="title"><div class="mt">${ptcEsc(monthTitle)}</div>
            <div class="sub">${ptcEsc(this._config.title)} · Total <b>${ptcEsc(this._money(monthTotal))}</b></div></div>
          <button class="ib" data-a="today" title="Today">●</button>
          <button class="ib notesbtn" data-a="notes" title="To add later">📝${pending ? `<span class="badge">${pending}</span>` : ""}</button>
          <button class="ib" data-a="tags" title="Tags">⚙</button>
          <button class="ib" data-a="next" aria-label="Next month">›</button>
        </div>
        <div class="grid wd">${wd.map((w) => `<div>${ptcEsc(w)}</div>`).join("")}</div>
        <div class="grid">${cells}</div>
        ${legend ? `<div class="legend">${legend}</div>` : ""}
        ${this._timelineHtml()}
        ${this._modal ? this._modalHtml() : ""}
      </ha-card>`;
    if (this._error) {
      const x = this._q("[data-err]");
      if (x) x.textContent = this._error;
    }
  }

  // Timeline for the displayed month, filtered by the search text.
  _timelineParts() {
    const loc = this._locale();
    const todayStr = this._todayStr();
    const prefix = `${this._view.getFullYear()}-${ptcPad(this._view.getMonth() + 1)}-`;
    let list = this._data.entries.filter((e) => e.date.startsWith(prefix));
    const words = this._search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      list = list.filter((e) => {
        const hay = `${e.name} ${e.note || ""} ${e.link || ""} ${this._tag(e.tag).name}`.toLocaleLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    list.sort((a, b) => (a.date === b.date ? b.amount - a.amount : a.date < b.date ? -1 : 1));
    const total = list.reduce((s, e) => s + e.amount, 0);
    const dayNum = (ds) => { const [y, m, d] = ds.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };

    const groups = [];
    for (const e of list) {
      const g = groups[groups.length - 1];
      if (g && g.date === e.date) g.items.push(e); else groups.push({ date: e.date, items: [e] });
    }
    const body = groups.map((g) => {
      const diff = dayNum(g.date) - dayNum(todayStr);
      const rel = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday" : diff > 0 ? `in ${diff} days` : `${-diff} days ago`;
      const [y, m, d] = g.date.split("-").map(Number);
      const label = new Intl.DateTimeFormat(loc, { weekday: "long", day: "numeric", month: "long" }).format(new Date(y, m - 1, d));
      const dayTotal = g.items.reduce((s, e) => s + e.amount, 0);
      const items = g.items.map((e) => {
        const t = this._tag(e.tag);
        const col = ptcSafeColor(t.color);
        const inst = e.group ? `<span class="inst">${ptcInt(e.idx)}/${ptcInt(e.total)}</span>` : "";
        const note = e.note ? `<div class="note">${ptcEsc(e.note)}</div>` : "";
        const link = ptcLinkHtml(e.link);
        return `<div class="titem" style="border-left-color:${col}" data-a="day" data-d="${ptcEsc(g.date)}">
          <div class="top"><span class="nm">${ptcEsc(e.name)}</span><span class="am">${ptcEsc(this._money(e.amount))}</span></div>
          <div class="meta"><span class="chip" style="background:${col};color:${ptcTextOn(col)}">${ptcEsc(t.name)}</span>${inst}</div>
          ${note}${link}
        </div>`;
      }).join("");
      return `<div class="tgroup${diff < 0 ? " past" : ""}">
        <div class="tdate"><i class="tdot"></i><b>${ptcEsc(label)}</b><span class="rel">${ptcEsc(rel)}</span>${g.items.length > 1 ? `<span class="dsum">${ptcEsc(this._money(dayTotal))}</span>` : ""}</div>
        ${items}
      </div>`;
    }).join("");

    const empty = words.length ? "No matches." : "No payments this month.";
    // "Left" = due today or later; payments dated before today count as paid.
    const left = list.filter((e) => e.date >= todayStr);
    const leftTotal = left.reduce((s, e) => s + e.amount, 0);
    const paidTotal = total - leftTotal;
    const plural = (n) => `payment${n === 1 ? "" : "s"}`;
    let main;
    if (!list.length) main = `0 payments`;
    else if (!left.length) main = `All paid · <b>${ptcEsc(this._money(total))}</b>`;
    else main = `${left.length} ${plural(left.length)} left · <b>${ptcEsc(this._money(leftTotal))}</b>`;
    const pct = total > 0 ? Math.round((paidTotal / total) * 100) : 0;
    const sum = list.length
      ? `<div>${main}</div><div class="paid">Paid ${ptcEsc(this._money(paidTotal))} of ${ptcEsc(this._money(total))}</div><div class="bar"><i style="width:${pct}%"></i></div>`
      : `<div>${main}</div>`;
    return {
      list: body || `<div class="empty-msg">${empty}</div>`,
      sum,
    };
  }

  _timelineHtml() {
    const monthName = new Intl.DateTimeFormat(this._locale(), { month: "long", year: "numeric" }).format(this._view);
    const p = this._timelineParts();
    return `<div class="tl">
      <div class="tl-head">
        <div class="tl-title">${ptcEsc(monthName)} payments</div>
        <div class="tl-sum" data-tl-sum>${p.sum}</div>
      </div>
      <input class="search" type="search" data-f="search" placeholder="Search name, note or link…" value="${ptcEsc(this._search)}" autocomplete="off">
      <div class="tl-list" data-tl-list>${p.list}</div>
    </div>`;
  }

  _modalHtml() {
    return `<div class="overlay" data-a="backdrop"><div class="modal">${this._modal === "tags" ? this._tagsHtml() : this._modal === "notes" ? this._notesHtml() : this._dayHtml()}</div></div>`;
  }

  _dayHtml() {
    const loc = this._locale();
    const [y, m, d] = this._day.split("-").map(Number);
    const title = new Intl.DateTimeFormat(loc, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(y, m - 1, d));
    if (this._form) return this._formHtml(title);

    const list = this._data.entries.filter((e) => e.date === this._day);
    const total = list.reduce((s, e) => s + e.amount, 0);
    const rows = list.map((e) => {
      const t = this._tag(e.tag);
      const col = ptcSafeColor(t.color);
      const inst = e.group ? `<span class="inst">installment ${ptcInt(e.idx)}/${ptcInt(e.total)}</span>` : "";
      const link = ptcLinkHtml(e.link);
      const eid = ptcEsc(e.id);
      const note = e.note ? `<div class="note">${ptcEsc(e.note)}</div>` : "";
      const acts = this._del === e.id
        ? `<div class="delq">${e.group
            ? `<button class="sm" data-a="del-one" data-id="${eid}">Only this</button>${e.idx < e.total ? `<button class="sm danger" data-a="del-next" data-id="${eid}">This &amp; following</button>` : ""}<button class="sm danger" data-a="del-all" data-id="${eid}">All</button>`
            : `<button class="sm danger" data-a="del-one" data-id="${eid}">Delete</button>`}
            <button class="sm" data-a="del-cancel">Cancel</button></div>`
        : `<div class="acts"><button class="ib sm" data-a="edit" data-id="${eid}" title="Edit">✎</button><button class="ib sm" data-a="del" data-id="${eid}" title="Delete">🗑</button></div>`;
      return `<div class="item" style="border-left-color:${col}">
        <div class="top">
          <span class="chip" style="background:${col};color:${ptcTextOn(col)}">${ptcEsc(t.name)}</span>
          ${inst}
          <span class="am">${ptcEsc(this._money(e.amount))}</span>
        </div>
        <div class="nm">${ptcEsc(e.name)}</div>
        ${note}
        ${link}
        ${acts}
      </div>`;
    }).join("");

    return `
      <div class="mh"><div class="mtitle">${ptcEsc(title)}</div><button class="ib" data-a="close">✕</button></div>
      <div class="list">${rows || `<div class="empty-msg">No payments on this day.</div>`}</div>
      ${list.length ? `<div class="sum">Total <b>${ptcEsc(this._money(total))}</b></div>` : ""}
      <div class="err" data-err></div>
      <button class="primary" data-a="add">+ Add</button>`;
  }

  _formHtml(title) {
    const f = this._form;
    const chips = this._data.tags.map((t) =>
      `<button class="chip sel${f.tag === t.id ? " on" : ""}" data-a="pick-tag" data-id="${ptcEsc(t.id)}"
        style="--c:${ptcSafeColor(t.color)};background:${f.tag === t.id ? ptcSafeColor(t.color) : "transparent"};color:${f.tag === t.id ? ptcTextOn(t.color) : "var(--primary-text-color)"}">${ptcEsc(t.name)}</button>`
    ).join("");
    const editing = !!f.id;
    let extra = "";
    if (editing) {
      extra = `<label>Date<input data-f="date" type="date" value="${ptcEsc(f.date)}"></label>`;
      if (f.following > 0) {
        extra += `<button class="toggle${f.applyNext ? " on" : ""}" data-a="toggle-next">${f.applyNext ? "☑" : "☐"} Apply to this and all following installments (${f.following} more)</button>
          <div class="hint">Name, amount, tag, link, note and date change are applied to every following installment (dates shift month by month).</div>`;
      }
    } else {
      extra = `<button class="toggle${f.inst ? " on" : ""}" data-a="toggle-inst">${f.inst ? "☑" : "☐"} Installments</button>
        ${f.inst ? `<label>How many installments? (including this month)<input data-f="count" type="number" min="2" max="60" inputmode="numeric" value="${ptcEsc(f.count)}"></label>
          <div class="hint" data-hint>${ptcEsc(this._instHint(f.count))}</div>` : ""}`;
    }
    return `
      <div class="mh"><div class="mtitle">${editing ? "Edit · " : ""}${ptcEsc(title)}</div><button class="ib" data-a="close">✕</button></div>
      <div class="form">
        <label>Product / description<input data-f="name" type="text" value="${ptcEsc(f.name)}" placeholder="e.g. Headphones" autocomplete="off"></label>
        <label>Amount (${ptcEsc(this._currency())})<input data-f="amount" type="text" inputmode="decimal" value="${ptcEsc(f.amount)}" placeholder="0.00" autocomplete="off"></label>
        <div class="lbl">Tag</div>
        <div class="chips">${chips}<button class="chip ghost" data-a="tags">⚙ Edit tags</button></div>
        <label>Link (optional)<input data-f="link" type="text" inputmode="url" value="${ptcEsc(f.link)}" placeholder="https://..." autocomplete="off"></label>
        <label>Note (optional)<textarea data-f="note" rows="3" placeholder="What we bought, order number, return deadline...">${ptcEsc(f.note)}</textarea></label>
        ${extra}
        <div class="actions">
          <button data-a="cancel-form">Back</button>
          <button class="primary" data-a="save">Save</button>
        </div>
        <div class="err" data-err></div>
      </div>`;
  }

  _instHint(count) {
    const n = Math.max(2, Math.min(60, parseInt(count, 10) || 2));
    const last = ptcAddMonths(this._day, n - 1);
    const [y, m, d] = last.split("-").map(Number);
    const txt = new Intl.DateTimeFormat(this._locale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date(y, m - 1, d));
    return `${n} installments · same day every month · last: ${txt}`;
  }

  _notesHtml() {
    const notes = this._data.notes || [];
    const rows = notes.map((n) => `
      <div class="nrow${n.done ? " done" : ""}">
        <button class="ck" data-a="note-toggle" data-id="${ptcEsc(n.id)}" aria-label="Toggle">${n.done ? "☑" : "☐"}</button>
        <span class="ntext" data-a="note-toggle" data-id="${ptcEsc(n.id)}">${ptcEsc(n.text)}</span>
        <button class="ib sm" data-a="note-del" data-id="${ptcEsc(n.id)}" title="Delete">🗑</button>
      </div>`).join("");
    const doneCount = notes.filter((n) => n.done).length;
    return `
      <div class="mh"><div class="mtitle">To add later</div><button class="ib" data-a="notes-close">✕</button></div>
      <div class="hint">Purchases to enter once they actually hit your account.</div>
      <div class="trow">
        <input type="text" data-f="note-new" placeholder="e.g. Amazon headphones – charged in 3 days" autocomplete="off" enterkeyhint="done">
        <button class="sm primary" data-a="note-add">Add</button>
      </div>
      <div class="list">${rows || `<div class="empty-msg">Nothing to add right now.</div>`}</div>
      <div class="err" data-err></div>
      ${doneCount ? `<button class="sm" data-a="note-clear">Clear ${doneCount} done</button>` : ""}
      <button class="primary" data-a="notes-close">Done</button>`;
  }

  _tagsHtml() {
    const rows = this._data.tags.map((t) => `
      <div class="trow">
        <input type="color" data-f="tag-color" data-id="${ptcEsc(t.id)}" value="${ptcSafeColor(t.color)}">
        <input type="text" data-f="tag-name" data-id="${ptcEsc(t.id)}" value="${ptcEsc(t.name)}">
        <button class="ib sm" data-a="tag-del" data-id="${ptcEsc(t.id)}" title="Delete">🗑</button>
      </div>`).join("");
    return `
      <div class="mh"><div class="mtitle">Tags</div><button class="ib" data-a="tags-close">✕</button></div>
      <div class="list">${rows}</div>
      <div class="trow new">
        <input type="color" data-f="new-color" value="#9b59b6">
        <input type="text" data-f="new-name" placeholder="New tag (e.g. Amazon)">
        <button class="sm primary" data-a="tag-add">Add</button>
      </div>
      <div class="err" data-err></div>
      <button class="primary" data-a="tags-close">Done</button>`;
  }

  // ---------- Events ----------
  _q(sel) { return this.shadowRoot.querySelector(sel); }

  _capture() {
    if (!this._form) return;
    const g = (k) => this._q(`[data-f=${k}]`);
    if (g("name")) this._form.name = g("name").value;
    if (g("amount")) this._form.amount = g("amount").value;
    if (g("count")) this._form.count = g("count").value;
    if (g("link")) this._form.link = g("link").value;
    if (g("note")) this._form.note = g("note").value;
    if (g("date")) this._form.date = g("date").value;
  }

  _onInput(e) {
    const t = e.target;
    if (!t || !t.dataset) return;
    if (t.dataset.f === "count") {
      const h = this._q("[data-hint]");
      if (h) h.textContent = this._instHint(t.value);
    } else if (t.dataset.f === "search") {
      this._search = t.value;
      const p = this._timelineParts();
      const list = this._q("[data-tl-list]"), sum = this._q("[data-tl-sum]");
      if (list) list.innerHTML = p.list;
      if (sum) sum.innerHTML = p.sum;
    }
  }

  _onKey(e) {
    const t = e.target;
    if (e.key === "Enter" && t && t.dataset && t.dataset.f === "note-new") {
      e.preventDefault();
      this._addNote();
    }
  }

  async _addNote() {
    const inp = this._q("[data-f=note-new]");
    const text = inp ? inp.value.trim() : "";
    if (!text) return;
    if (!(await this._mutate({ type: "payment_tracker/notes/add", text }))) return;
    this._render();
    const again = this._q("[data-f=note-new]");
    if (again) again.focus();
  }

  async _onChange(e) {
    const t = e.target;
    if (!t || !t.dataset) return;
    const f = t.dataset.f;
    if (f === "tag-color" || f === "tag-name") {
      const tag = this._data.tags.find((x) => x.id === t.dataset.id);
      if (!tag) return;
      const change = f === "tag-color" ? { color: ptcSafeColor(t.value) } : { name: t.value.trim() };
      if (f === "tag-name" && !change.name) { this._render(); return; } // empty name: put the old one back
      const ok = await this._mutate({ type: "payment_tracker/tags/update", tag_id: tag.id, ...change });
      this._render(); // on failure this puts the stored value back into the field; the error is shown again
      if (!ok && this._error) this._fail(this._error);
    }
  }

  _onClick(e) {
    if (e.target.closest("a")) return; // let links open normally
    const el = e.target.closest("[data-a]");
    if (!el) return;
    const a = el.dataset.a;
    this._error = null;
    if (["save", "del-one", "del-next", "del-all", "note-add", "note-toggle", "note-del", "note-clear", "tag-add", "tag-del"].includes(a)) {
      this._act(a, el);
      return;
    }
    if (a === "backdrop") {
      if (e.target !== el) return; // only close when clicking the dimmed background
      return this._closeAll();
    }
    switch (a) {
      case "prev": this._view = new Date(this._view.getFullYear(), this._view.getMonth() - 1, 1); break;
      case "next": this._view = new Date(this._view.getFullYear(), this._view.getMonth() + 1, 1); break;
      case "today": { const n = new Date(); this._view = new Date(n.getFullYear(), n.getMonth(), 1); break; }
      case "day": this._day = el.dataset.d; this._modal = "day"; this._form = null; this._del = null; break;
      case "close": return this._closeAll();
      case "add":
        this._form = { name: "", amount: "", tag: this._data.tags[0] ? this._data.tags[0].id : "", inst: false, count: 3, link: "", note: "" };
        break;
      case "edit": {
        const en = this._data.entries.find((x) => x.id === el.dataset.id);
        if (!en) return;
        const following = en.group ? this._data.entries.filter((x) => x.group === en.group && x.idx > en.idx).length : 0;
        this._form = { id: en.id, group: en.group || null, idx: en.idx, following, applyNext: following > 0, date: en.date,
          name: en.name, amount: String(en.amount), tag: en.tag, inst: false, count: 3, link: en.link || "", note: en.note || "" };
        this._del = null; break;
      }
      case "toggle-next": this._capture(); this._form.applyNext = !this._form.applyNext; break;
      case "cancel-form": this._form = null; break;
      case "pick-tag": this._capture(); this._form.tag = el.dataset.id; break;
      case "toggle-inst": this._capture(); this._form.inst = !this._form.inst; break;
      case "del": this._del = el.dataset.id; break;
      case "del-cancel": this._del = null; break;
      case "notes": this._modal = "notes"; break;
      case "notes-close": this._modal = null; break;
      case "tags": this._capture(); this._modal = "tags"; break;
      case "tags-close":
        if (this._form && !this._data.tags.some((t) => t.id === this._form.tag)) this._form.tag = this._data.tags[0] ? this._data.tags[0].id : "";
        this._modal = this._day ? "day" : null; break;
      case "retry": this._load(); return;
      case "dismiss-error": break;
      default: return;
    }
    this._render();
  }

  // Everything that changes data: one request for one record, and the screen only changes once the server accepted it.
  async _act(a, el) {
    const id = el.dataset.id;
    switch (a) {
      case "save":
        if (await this._saveForm()) this._render();
        return;
      case "del-one":
      case "del-next":
      case "del-all": {
        const scope = a === "del-one" ? "one" : a === "del-next" ? "following" : "all";
        if (await this._mutate({ type: "payment_tracker/entries/delete", entry_id: id, scope })) { this._del = null; this._render(); }
        return;
      }
      case "note-add": await this._addNote(); return;
      case "note-toggle": {
        const n = this._data.notes.find((x) => x.id === id);
        if (n && (await this._mutate({ type: "payment_tracker/notes/update", note_id: id, done: !n.done }))) this._render();
        return;
      }
      case "note-del":
        if (await this._mutate({ type: "payment_tracker/notes/delete", note_id: id })) this._render();
        return;
      case "note-clear":
        if (await this._mutate({ type: "payment_tracker/notes/clear_done" })) this._render();
        return;
      case "tag-add": {
        const n = this._q("[data-f=new-name]"), c = this._q("[data-f=new-color]");
        const name = n.value.trim();
        if (!name) { this._err("Tag name is required."); return; }
        if (this._data.tags.some((t) => t.name.toLowerCase() === name.toLowerCase())) { this._err("This tag already exists."); return; }
        if (await this._mutate({ type: "payment_tracker/tags/add", name, color: ptcSafeColor(c.value) })) this._render();
        return;
      }
      case "tag-del":
        if (this._data.entries.some((x) => x.tag === id)) { this._err("This tag is used by payments and can't be deleted."); return; }
        if (await this._mutate({ type: "payment_tracker/tags/delete", tag_id: id })) this._render();
        return;
    }
  }

  _closeAll() { this._modal = null; this._day = null; this._form = null; this._del = null; this._render(); }

  _err(msg) { const x = this._q("[data-err]"); if (x) x.textContent = msg; }

  async _saveForm() {
    this._capture();
    const f = this._form;
    const name = f.name.trim();
    const amount = ptcParseAmount(f.amount);
    if (!name) { this._err("Product name is required."); return false; }
    if (!(amount > 0)) { this._err("Enter a valid amount (e.g. 12.50 or 12,50)."); return false; }
    if (!f.tag) { this._err("Pick a tag."); return false; }
    const link = ptcNormUrl(f.link);
    if (link === null) { this._err("Link is not valid (http/https)."); return false; }
    const note = f.note.trim();
    const amt = Math.round(amount * 100) / 100;

    if (f.id) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || "")) { this._err("Pick a valid date."); return false; }
      const dateChanged = f.date !== (this._data.entries.find((x) => x.id === f.id) || {}).date;
      const r = await this._mutate({
        type: "payment_tracker/entries/update", entry_id: f.id, date: f.date, name, tag: f.tag,
        amount: amt, link, note, following: !!(f.group && f.applyNext),
      });
      if (!r) return false;
      if (dateChanged) {
        const [y, m] = f.date.split("-").map(Number);
        this._day = f.date;
        this._view = new Date(y, m - 1, 1);
      }
      this._form = null;
      return true;
    }

    let n = 1;
    if (f.inst) {
      n = parseInt(f.count, 10);
      if (!(n >= 2 && n <= 60)) { this._err("Installments must be between 2 and 60."); return false; }
    }
    const r = await this._mutate({
      type: "payment_tracker/entries/add", date: this._day, name, tag: f.tag,
      amount: amt, link, note, installments: n,
    });
    if (!r) return false;
    this._form = null;
    return true;
  }

  _css() {
    return `
      ha-card { padding: 12px; position: relative; }
      * { box-sizing: border-box; }
      button { font: inherit; cursor: pointer; border: 1px solid var(--divider-color); background: var(--secondary-background-color, transparent); color: var(--primary-text-color); border-radius: 8px; padding: 8px 12px; }
      button.primary { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: transparent; font-weight: 600; }
      button.danger { background: var(--error-color, #db4437); color: #fff; border-color: transparent; }
      button.sm { padding: 4px 8px; font-size: 12px; }
      .ib { background: transparent; border: none; font-size: 18px; padding: 6px 10px; line-height: 1; }
      .ib.sm { font-size: 14px; padding: 4px 6px; }
      .head { display: flex; align-items: center; gap: 2px; margin-bottom: 8px; }
      .title { flex: 1; text-align: center; }
      .mt { font-size: 1.2em; font-weight: 600; text-transform: capitalize; }
      .sub { font-size: 0.8em; color: var(--secondary-text-color); }
      .grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; }
      .wd div { text-align: center; font-size: 0.75em; color: var(--secondary-text-color); padding: 4px 0; }
      .cell { min-height: 68px; border-radius: 12px; padding: 4px; position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 1px; overflow: hidden; }
      .cell.empty { visibility: hidden; }
      .cell.day { background: var(--secondary-background-color, rgba(127,127,127,.08)); cursor: pointer; transition: transform .1s, box-shadow .1s; }
      .cell.day:hover { transform: translateY(-1px); box-shadow: 0 2px 8px rgba(0,0,0,.25); }
      .cell.day.has { background: var(--bg); color: var(--fg); text-shadow: var(--sh); }
      .cell.today { box-shadow: 0 0 0 2px var(--primary-color); }
      .cell.today .n { text-decoration: underline; text-underline-offset: 3px; }
      .n { font-size: 1.15em; font-weight: 700; line-height: 1.1; }
      .tot { font-size: 0.72em; font-weight: 600; line-height: 1.1; opacity: .95; }
      .cnt { position: absolute; top: 3px; right: 5px; font-size: 0.65em; font-weight: 700; opacity: .9; }
      .lg i { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
      .tl { margin-top: 22px; }
      .tl-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
      .tl-title { font-size: 1.35em; font-weight: 700; text-transform: capitalize; }
      .tl-sum { font-size: 1em; color: var(--secondary-text-color); display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
      .tl-sum .paid { font-size: 0.8em; }
      .bar { width: 150px; height: 5px; border-radius: 3px; background: var(--divider-color); overflow: hidden; }
      .bar i { display: block; height: 100%; background: var(--primary-color); }
      .tl-sum b { color: var(--primary-text-color); font-size: 1.1em; }
      .search { margin-bottom: 14px; }
      .tl-list { position: relative; margin-left: 8px; padding-left: 24px; border-left: 3px solid var(--divider-color); display: flex; flex-direction: column; gap: 20px; }
      .tgroup.past { opacity: .6; }
      .tdate { display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; position: relative; flex-wrap: wrap; font-size: 1.05em; }
      .tdot { position: absolute; left: -35px; top: 3px; width: 14px; height: 14px; border-radius: 50%; background: var(--primary-color); border: 3px solid var(--card-background-color, #fff); }
      .rel { font-size: 0.85em; color: var(--secondary-text-color); }
      .dsum { margin-left: auto; font-weight: 700; }
      .titem { padding: 12px 14px 12px 16px; border-radius: 12px; border-left: 6px solid #888; background: var(--secondary-background-color, rgba(127,127,127,.08)); margin-bottom: 8px; cursor: pointer; display: flex; flex-direction: column; gap: 6px; }
      .titem:hover { filter: brightness(1.08); }
      .titem .top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
      .titem .nm { font-weight: 600; font-size: 1.1em; word-break: break-word; }
      .titem .am { font-weight: 700; font-size: 1.15em; white-space: nowrap; }
      .titem .meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .titem .note { font-size: 0.95em; color: var(--secondary-text-color); white-space: pre-wrap; word-break: break-word; }
      .titem .lnk { font-size: 0.95em; color: var(--primary-color); text-decoration: none; word-break: break-all; }
      .notesbtn { position: relative; }
      .badge { position: absolute; top: 0; right: 0; min-width: 16px; height: 16px; border-radius: 8px; padding: 0 4px; background: var(--error-color, #db4437); color: #fff; font-size: 10px; font-weight: 700; line-height: 16px; text-align: center; }
      .nrow { display: flex; align-items: center; gap: 8px; padding: 6px 4px 6px 8px; border-radius: 10px; background: var(--secondary-background-color, rgba(127,127,127,.08)); }
      .nrow .ck { background: transparent; border: none; font-size: 20px; padding: 2px 4px; line-height: 1; }
      .nrow .ntext { flex: 1; cursor: pointer; word-break: break-word; }
      .nrow.done .ntext { text-decoration: line-through; color: var(--secondary-text-color); }
      .legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 10px; font-size: 0.85em; }
      .lg { display: inline-flex; align-items: center; gap: 5px; }
      .overlay { position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 12px; }
      .modal { background: var(--card-background-color, #fff); color: var(--primary-text-color); border-radius: 16px; padding: 18px; width: min(520px, 100%); max-height: 90vh; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
      .mh { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .mtitle { font-weight: 600; }
      .list { display: flex; flex-direction: column; gap: 6px; }
      .item { display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; padding: 10px 10px 10px 12px; border-radius: 10px; border-left: 5px solid #888; background: var(--secondary-background-color, rgba(127,127,127,.08)); }
      .item .top { grid-column: 1 / 2; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .item .am { margin-left: auto; font-size: 1.05em; }
      .item .nm { grid-column: 1 / 3; font-weight: 600; word-break: break-word; }
      .item .note { grid-column: 1 / 3; font-size: 0.85em; color: var(--secondary-text-color); white-space: pre-wrap; word-break: break-word; }
      .item .lnk { grid-column: 1 / 2; font-size: 0.85em; color: var(--primary-color); text-decoration: none; word-break: break-all; }
      .item .acts { grid-column: 2 / 3; justify-self: end; display: flex; }
      .item .delq { grid-column: 1 / 3; }
      .am { font-weight: 700; }
      .inst { font-size: 0.75em; color: var(--secondary-text-color); border: 1px solid var(--divider-color); border-radius: 10px; padding: 0 6px; }
      .delq { display: flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
      .chip { display: inline-block; padding: 2px 10px; border-radius: 12px; font-size: 0.8em; border: 1px solid transparent; white-space: nowrap; }
      button.chip { padding: 4px 12px; }
      button.chip.sel { border-color: var(--c); }
      button.chip.ghost { background: transparent; color: var(--secondary-text-color); border: 1px dashed var(--divider-color); }
      .empty-msg { color: var(--secondary-text-color); text-align: center; padding: 14px 0; }
      .sum { text-align: right; }
      .form { display: flex; flex-direction: column; gap: 10px; }
      .form label, .lbl { display: flex; flex-direction: column; gap: 4px; font-size: 0.85em; color: var(--secondary-text-color); }
      input[type=text], input[type=number], input[type=search], input[type=date], textarea { font: inherit; padding: 8px; border-radius: 8px; border: 1px solid var(--divider-color); background: var(--card-background-color, transparent); color: var(--primary-text-color); width: 100%; }
      .chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .toggle { text-align: left; }
      .toggle.on { border-color: var(--primary-color); }
      .hint { font-size: 0.8em; color: var(--secondary-text-color); }
      .actions { display: flex; gap: 8px; justify-content: flex-end; }
      .err { color: var(--error-color, #db4437); font-size: 0.85em; min-height: 1em; }
      .banner { background: var(--error-color, #db4437); color: #fff; border-radius: 8px; padding: 8px 12px; margin-bottom: 8px; font-size: 0.9em; cursor: pointer; }
      .banner[hidden] { display: none; }
      .state { display: flex; flex-direction: column; align-items: stretch; gap: 10px; padding: 24px 8px; text-align: center; color: var(--secondary-text-color); }
      .trow { display: flex; gap: 8px; align-items: center; }
      .trow input[type=color] { width: 40px; height: 34px; padding: 0; border: none; background: none; flex: none; }
      @media (max-width: 480px) { .cell { min-height: 54px; } .tot { font-size: 0.6em; } .n { font-size: 1em; } }
    `;
  }
}

if (!customElements.get("payment-tracker-card")) customElements.define("payment-tracker-card", PaymentTrackerCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "payment-tracker-card")) {
  window.customCards.push({
    type: "payment-tracker-card",
    name: "Payment Tracker",
    description: "Payment calendar with colour tags, installments and a searchable monthly timeline",
  });
}
