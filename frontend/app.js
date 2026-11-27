"use strict";

const $ = (sel) => document.querySelector(sel);
const state = {
  base: localStorage.getItem("zent_base") || "http://localhost:8080",
  targetId: localStorage.getItem("zent_target") || "",
  timer: null,
};

const AUTO_MS = 5000;

init();

function init() {
  $("#base").value = state.base;
  $("#base").addEventListener("change", (e) => {
    state.base = e.target.value.trim().replace(/\/+$/, "");
    localStorage.setItem("zent_base", state.base);
    loadTargets();
  });
  $("#target").addEventListener("change", (e) => {
    state.targetId = e.target.value;
    localStorage.setItem("zent_target", state.targetId);
    refresh();
  });
  $("#refresh").addEventListener("click", refresh);
  $("#auto").addEventListener("change", schedule);
  loadTargets();
}

function schedule() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  if ($("#auto").checked) state.timer = setInterval(refresh, AUTO_MS);
}

async function api(path) {
  const res = await fetch(state.base + path, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

function setStatus(msg, cls = "") {
  const el = $("#status");
  el.textContent = msg;
  el.className = "status " + cls;
}

async function loadTargets() {
  setStatus("memuat target…");
  try {
    const targets = await api("/api/targets");
    const sel = $("#target");
    sel.innerHTML = "";
    if (!targets.length) {
      sel.innerHTML = '<option>(belum ada target)</option>';
      setStatus("belum ada target", "err");
      return;
    }
    for (const t of targets) {
      const o = document.createElement("option");
      o.value = t.id;
      o.textContent = `${t.name} · ${t.kind}`;
      sel.appendChild(o);
    }
    if (!targets.some((t) => t.id === state.targetId)) {
      state.targetId = (targets.find((t) => t.kind === "snmp") || targets[0]).id;
    }
    sel.value = state.targetId;
    refresh();
    schedule();
  } catch (e) {
    setStatus("gagal memuat target: " + e.message, "err");
  }
}

async function refresh() {
  if (!state.targetId) return;
  try {
    const metrics = await api("/api/metrics/latest?target_id=" + encodeURIComponent(state.targetId));
    render(metrics);
    setStatus("diperbarui " + new Date().toLocaleTimeString(), "ok");
  } catch (e) {
    setStatus("error: " + e.message, "err");
  }
}

function render(metrics) {
  const iface = metrics.filter((x) => x.labels && x.labels.ifIndex !== undefined);
  const scalars = metrics.filter((x) => !(x.labels && x.labels.ifIndex !== undefined));

  const m = {};
  for (const x of scalars) m[x.metric] = x;
  const consumed = new Set([
    "hrProcessorLoad",
    "hrMemoryUsedPct", "hrMemoryUsedBytes", "hrMemoryTotalBytes",
    "hrDiskUsedPct", "hrDiskUsedBytes", "hrDiskTotalBytes",
    "sysUpTime",
  ]);

  renderSummary(m, consumed);
  renderPanels(m, consumed);
  renderOther(m, consumed);
  renderInterfaces(iface);
}

function renderSummary(m, consumed) {
  const cards = [];

  const cpu = m.hrProcessorLoad;
  if (cpu) {
    cards.push(pctCard("CPU Load", cpu.value, cpu.labels?.cores ? `${cpu.labels.cores} core` : ""));
  }

  const memPct = m.hrMemoryUsedPct;
  if (memPct) {
    cards.push(barCard("Memory", memPct.value, `${bytes(m.hrMemoryUsedBytes?.value)} / ${bytes(m.hrMemoryTotalBytes?.value)}`));
  }

  const diskPct = m.hrDiskUsedPct;
  if (diskPct) {
    cards.push(barCard("Disk", diskPct.value, `${bytes(m.hrDiskUsedBytes?.value)} / ${bytes(m.hrDiskTotalBytes?.value)}`));
  }

  const up = m.sysUpTime;
  if (up) {
    cards.push(`<div class="card"><div class="label">Uptime</div><div class="value">${uptime(up.value)}</div></div>`);
  }

  $("#summary").innerHTML = cards.length ? cards.join("") : '<div class="empty">Belum ada data sensor. Pastikan target aktif & sudah polling.</div>';
}

function renderPanels(m, consumed) {
  const temps = [];
  const fans = [];
  const psu = [];
  const misc = [];

  for (const [name, x] of Object.entries(m)) {
    const n = name.toLowerCase();
    if (n.includes("temperature")) {
      consumed.add(name);
      temps.push(chip(name, fmt(x.value, 1), "°C"));
    } else if (n.includes("fan")) {
      consumed.add(name);
      const isState = n.includes("state");
      fans.push(chip(name, fmt(x.value, 0), isState ? "" : "rpm"));
    } else if (n.includes("psu") || n.includes("powersupply")) {
      consumed.add(name);
      psu.push(chip(name, fmt(x.value, 0), ""));
    } else if (n.includes("frequency")) {
      consumed.add(name);
      misc.push(chip(name, fmt(x.value, 0), "MHz"));
    }
  }

  const groups = [];
  if (temps.length) groups.push(group("Suhu", temps));
  if (fans.length) groups.push(group("Fan", fans));
  if (psu.length) groups.push(group("PSU", psu));
  if (misc.length) groups.push(group("Lain", misc));

  $("#panels").innerHTML = groups.join("");
}

function renderOther(m, consumed) {
  const rows = Object.entries(m).filter(([name]) => !consumed.has(name));
  const wrap = $("#other-wrap");
  if (!rows.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  const body = rows
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, x]) => {
      const labels = x.labels && Object.keys(x.labels).length ? Object.entries(x.labels).map(([k, v]) => `${k}=${v}`).join(", ") : "—";
      return `<tr><td>${esc(name)}</td><td class="mono">${fmt(x.value, 2)}</td><td class="mono">${esc(labels)}</td></tr>`;
    })
    .join("");
  $("#other").innerHTML = `<thead><tr><th>Metrik</th><th>Nilai</th><th>Label</th></tr></thead><tbody>${body}</tbody>`;
}

function renderInterfaces(rows) {
  const wrap = $("#iface-wrap");
  if (!rows.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  const byIdx = {};
  for (const x of rows) {
    const idx = String(x.labels.ifIndex);
    (byIdx[idx] = byIdx[idx] || {})[x.metric] = x.value;
  }
  const idxs = Object.keys(byIdx).sort((a, b) => Number(a) - Number(b));
  const body = idxs
    .map((idx) => {
      const d = byIdx[idx];
      return `<tr>
        <td class="mono">${esc(idx)}</td>
        <td>${oper(d.ifOperStatus)}</td>
        <td class="mono">${speed(d.ifSpeed)}</td>
        <td class="mono">${bytes(d.ifInOctets)}</td>
        <td class="mono">${bytes(d.ifOutOctets)}</td>
        <td class="mono">${fmt(d.ifInErrors, 0)}</td>
        <td class="mono">${fmt(d.ifOutErrors, 0)}</td>
      </tr>`;
    })
    .join("");
  $("#iface").innerHTML =
    "<thead><tr><th>ifIndex</th><th>Status</th><th>Speed</th><th>In</th><th>Out</th><th>InErr</th><th>OutErr</th></tr></thead><tbody>" +
    body +
    "</tbody>";
}

/* ---- components ---- */

function pctCard(label, value, sub) {
  const cls = barClass(value);
  return `<div class="card ${cls === "danger" ? "danger" : cls === "warn" ? "warn" : ""}">
    <div class="label">${esc(label)}</div>
    <div class="value">${fmt(value, 1)}<small>%</small></div>
    <div class="bar ${cls}"><span style="width:${clamp(value)}%"></span></div>
    ${sub ? `<div class="sub">${esc(sub)}</div>` : ""}
  </div>`;
}

function barCard(label, value, sub) {
  const cls = barClass(value);
  return `<div class="card ${cls === "danger" ? "danger" : cls === "warn" ? "warn" : ""}">
    <div class="label">${esc(label)}</div>
    <div class="value">${fmt(value, 1)}<small>%</small></div>
    <div class="bar ${cls}"><span style="width:${clamp(value)}%"></span></div>
    <div class="sub">${esc(sub)}</div>
  </div>`;
}

function group(title, chips) {
  return `<div class="card" style="grid-column:1/-1"><div class="label">${esc(title)}</div><div class="chips">${chips.join("")}</div></div>`;
}

function chip(name, value, unit) {
  return `<div class="chip"><span class="k">${esc(friendly(name))}</span><span class="v">${value}${unit ? `<small>${unit}</small>` : ""}</span></div>`;
}

/* ---- helpers ---- */

function oper(v) {
  if (v === null || v === undefined) return "—";
  const map = { 1: "up", 2: "down", 3: "testing", 4: "unknown", 5: "dormant", 6: "notPresent", 7: "lowerLayerDown" };
  const code = Math.round(Number(v));
  const name = map[code] || String(v);
  const cls = code === 1 ? "up" : "down";
  return `<span class="badge ${cls}">${esc(name)}</span>`;
}
function speed(v) {
  if (v === null || v === undefined || Number(v) <= 0) return "—";
  const b = Number(v);
  if (b >= 1e9) return (b / 1e9).toFixed(b % 1e9 ? 1 : 0) + " Gbps";
  if (b >= 1e6) return (b / 1e6).toFixed(0) + " Mbps";
  if (b >= 1e3) return (b / 1e3).toFixed(0) + " kbps";
  return b + " bps";
}
function barClass(v) {
  if (v >= 90) return "danger";
  if (v >= 75) return "warn";
  return "";
}
function clamp(v) {
  return Math.max(0, Math.min(100, Number(v) || 0));
}
function fmt(v, d) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(d);
}
function bytes(n) {
  if (n === null || n === undefined) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return v.toFixed(i ? 1 : 0) + " " + u[i];
}
function uptime(ticks) {
  // sysUpTime is in TimeTicks (1/100 s)
  let s = Math.floor(Number(ticks) / 100);
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const mn = Math.floor(s / 60);
  return `${d}h ${h}j ${mn}m`;
}
function friendly(name) {
  return name.replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
