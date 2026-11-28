"use strict";

const $ = (sel) => document.querySelector(sel);
const AUTO_MS = 5000;
const WAIT_LIMIT_MS = 120000;

const state = {
  base: localStorage.getItem("zent_base") || "http://localhost:8080",
  kind: "snmp",
  discovery: null,
  targetId: "",
  timer: null,
  waited: 0,
};

init();

function init() {
  $("#base").value = state.base;
  $("#base").addEventListener("change", (e) => {
    state.base = e.target.value.trim().replace(/\/+$/, "");
    localStorage.setItem("zent_base", state.base);
  });
  document.querySelectorAll('input[name="kind"]').forEach((el) =>
    el.addEventListener("change", (e) => setKind(e.target.value))
  );
  $("#connect").addEventListener("submit", onConnect);
  $("#back").addEventListener("click", resetToStep1);
  $("#retry").addEventListener("click", resetToStep1);
  $("#create").addEventListener("click", doCreate);
}

function setKind(kind) {
  state.kind = kind;
  const icmp = kind === "icmp";
  $("#snmp-fields").classList.toggle("hidden", icmp);
  $("#icmp-fields").classList.toggle("hidden", !icmp);
  $("#kind-sub").textContent = icmp ? "Ping" : "SNMP (+ping)";
  $("#step1 h2").textContent = icmp ? "1. Ping ICMP" : "1. Koneksi SNMP (+ping)";
  $("#connect-btn").textContent = icmp ? "Tambah & Mulai Pantau" : "Deteksi";
}

function onConnect(e) {
  if (state.kind === "icmp") return doCreateICMP(e);
  return doDiscover(e);
}


function setStatus(msg, cls = "") {
  const el = $("#status");
  el.textContent = msg;
  el.className = "status " + cls;
}

function show(id) {
  document.getElementById(id).classList.remove("hidden");
}
function hide(id) {
  document.getElementById(id).classList.add("hidden");
}

async function api(path, opts) {
  const res = await fetch(state.base + path, opts);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `${res.status} ${res.statusText}`);
  return body;
}

/* ---- step 1: discovery ---- */

async function doDiscover(e) {
  e.preventDefault();
  const req = {
    host: $("#host").value.trim(),
    port: 161,
    version: $("#version").value,
    community: $("#community").value,
    profile: $("#profile").value,
    timeout_seconds: 10,
  };
  const name = $("#name").value.trim();
  setStatus("mendeteksi perangkat…");
  try {
    const res = await api("/api/discover", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      renderFail(res);
      return;
    }
    state.discovery = { res, req, name };
    setStatus("perangkat terdeteksi", "ok");
    renderDiscovery(res);
  } catch (err) {
    setStatus("gagal menghubungi server: " + err.message, "err");
  }
}

function renderFail(res) {
  hide("step1");
  show("step-fail");
  $("#fail-msg").innerHTML =
    `<div class="err">${esc(res.error || "deteksi gagal")}</div>` +
    `<div class="hint">${esc(res.hint || "")}</div>`;
  setStatus("deteksi gagal", "err");
}

function renderDiscovery(res) {
  hide("step1");
  show("step2");

  const sys = res.sys || {};
  const chips = [
    chip("Nama", esc(sys.name || "—"), ""),
    chip("Vendor", esc(res.vendor || "tidak dikenal"), ""),
    chip("Profil", esc(res.profile || "—"), ""),
    chip("Interface", String((res.interfaces || []).length), ""),
  ];
  $("#identity").innerHTML =
    `<div class="chips">${chips.join("")}</div>` +
    (sys.descr ? `<div class="muted" style="margin-top:8px">${esc(sys.descr)}</div>` : "");

  const available = res.groups || ["system", "interfaces"];
  const labels = { system: "System (otomatis)", cpu: "CPU", memory: "Memory/Disk", interfaces: "Interface", health: "Health (suhu/fan/PSU)" };
  const order = ["system", "cpu", "memory", "interfaces", "health"];
  const html = order
    .filter((g) => available.includes(g))
    .map((g) => {
      if (g === "system") {
        return `<label class="group-opt disabled"><input type="checkbox" checked disabled data-group="system" /> ${labels[g]}</label>`;
      }
      return `<label class="group-opt"><input type="checkbox" checked data-group="${g}" /> ${labels[g]}</label>`;
    })
    .join("");
  $("#groups").innerHTML = html;

  $("#groups").querySelectorAll('input[data-group="interfaces"]').forEach((el) =>
    el.addEventListener("change", (e) => {
      if (e.target.checked) show("iface-select");
      else hide("iface-select");
    })
  );

  renderInterfacePicker(res.interfaces || []);
  if (available.includes("interfaces")) show("iface-select");
  else hide("iface-select");
}

function renderInterfacePicker(ifaces) {
  if (!ifaces.length) {
    $("#iface-list").innerHTML = '<div class="empty">Tidak ada interface terbaca.</div>';
    return;
  }
  const rows = ifaces.map((f) => {
    const up = Number(f.oper_status) === 1;
    return `<label class="iface-row">
      <input type="checkbox" data-ifindex="${esc(f.index)}" ${up ? "checked" : ""} />
      <span>${esc(f.name)} <small class="muted">${esc(f.descr || "")}</small></span>
      <span class="mono">${esc(f.index)}</span>
      <span>${oper(f.oper_status)} ${speed(f.speed)}</span>
    </label>`;
  });
  $("#iface-list").innerHTML = rows.join("");
}

/* ---- step 3: create + monitor ---- */

async function doCreateICMP(e) {
  e.preventDefault();
  const host = $("#icmp-host").value.trim();
  if (!host) {
    setStatus("IP / hostname wajib diisi", "err");
    return;
  }
  const name = $("#name").value.trim();
  const body = {
    name: name || host,
    kind: "icmp",
    interval_seconds: Number($("#icmp-interval").value) || 10,
    timeout_seconds: 10,
    enabled: true,
    config: {
      host,
      count: Number($("#icmp-count").value) || 4,
      privileged: false,
    },
  };

  setStatus("menyimpan target…");
  try {
    const created = await api("/api/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    state.targetId = created.id;
    localStorage.setItem("zent_target", created.id);
    hide("step1");
    show("step3");
    startMonitor();
  } catch (err) {
    setStatus("gagal menyimpan target: " + err.message, "err");
  }
}

async function doCreate() {
  const { res, req, name } = state.discovery;
  const selected = new Set(
    Array.from($("#groups").querySelectorAll("input[data-group]"))
      .filter((el) => el.checked)
      .map((el) => el.dataset.group)
  );
  selected.add("system");

  let interfaces = [];
  if (selected.has("interfaces")) {
    interfaces = Array.from($("#iface-list").querySelectorAll("input[data-ifindex]"))
      .filter((el) => el.checked)
      .map((el) => el.dataset.ifindex);
  } else {
    selected.delete("interfaces");
  }

  const body = {
    name: name || req.host,
    kind: "snmp",
    interval_seconds: 60,
    timeout_seconds: 10,
    enabled: true,
    config: {
      host: req.host,
      port: 161,
      version: req.version,
      community: req.community,
      profile: res.profile || req.profile || "",
      groups: Array.from(selected),
      interfaces,
    },
  };

  setStatus("menyimpan target…");
  try {
    const created = await api("/api/targets", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    state.targetId = created.id;
    localStorage.setItem("zent_target", created.id);
    hide("step2");
    show("step3");
    startMonitor();
  } catch (err) {
    setStatus("gagal menyimpan target: " + err.message, "err");
  }
}

function startMonitor() {
  state.waited = 0;
  show("waiting");
  $("#wait-msg").textContent =
    state.kind === "icmp"
      ? "Menunggu respons ping…"
      : "Perangkat sedang mengambil data, mohon tunggu 1–5 menit…";
  pollLatest();
  state.timer = setInterval(pollLatest, AUTO_MS);
}

async function pollLatest() {
  try {
    const metrics = await api("/api/metrics/latest?target_id=" + encodeURIComponent(state.targetId));
    if (metrics && metrics.length) {
      if (state.timer) clearInterval(state.timer);
      state.timer = null;
      hide("waiting");
      render(metrics);
      setStatus("data diterima · " + new Date().toLocaleTimeString(), "ok");
      return;
    }
  } catch (err) {
    setStatus("error: " + err.message, "err");
  }
  state.waited += AUTO_MS;
  if (state.waited >= WAIT_LIMIT_MS) {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    $("#wait-msg").textContent =
      state.kind === "icmp"
        ? "Belum ada respons ping. Cek host aktif dan izin ICMP di jaringan."
        : "Belum ada data. Cek setting SNMP (community, firewall UDP/161) dan pastikan perangkat aktif.";
  }
}

/* ---- monitoring render (helpers mirrored from ../app.js) ---- */

function render(metrics) {
  const isICMP = (x) => x.metric && x.metric.startsWith("icmp.");
  const isIface = (x) => x.labels && x.labels.ifIndex !== undefined;
  const icmp = metrics.filter((x) => isICMP(x) && !isIface(x));
  const iface = metrics.filter((x) => !isICMP(x) && isIface(x));
  const scalars = metrics.filter((x) => !isICMP(x) && !isIface(x));
  const m = {};
  for (const x of scalars) m[x.metric] = x;

  const consumed = new Set([
    "hrProcessorLoad",
    "hrMemoryUsedPct", "hrMemoryUsedBytes", "hrMemoryTotalBytes",
    "hrDiskUsedPct", "hrDiskUsedBytes", "hrDiskTotalBytes",
    "sysUpTime",
  ]);

  const cards = [...icmpCards(icmp), ...summaryCards(m)];
  $("#summary").innerHTML = cards.length
    ? cards.join("")
    : '<div class="empty">Belum ada data. Pastikan target aktif & sudah polling.</div>';

  renderPanels(m, consumed);
  renderOther(m, consumed);
  renderInterfaces(iface);
}

function icmpCards(metrics) {
  const m = {};
  for (const x of metrics) m[x.metric] = x;

  const cards = [];
  const up = m["icmp.up"];
  if (up) {
    const isUp = Number(up.value) >= 1;
    const text = up.display_value || (isUp ? "Up" : "Down");
    cards.push(`<div class="card ${isUp ? "" : "danger"}">
      <div class="label">Reachable</div>
      <div class="value"><span class="badge ${isUp ? "up" : "down"}">${esc(text)}</span></div>
    </div>`);
  }

  const lat = m["icmp.rtt_avg_ms"] || m["icmp.rtt_ms"];
  if (lat) {
    const min = m["icmp.rtt_min_ms"];
    const max = m["icmp.rtt_max_ms"];
    const sub = min && max ? `min ${fmt(min.value, 1)} · max ${fmt(max.value, 1)} ms` : "";
    cards.push(`<div class="card">
      <div class="label">Latency (avg)</div>
      <div class="value">${fmt(lat.value, 1)}<small>ms</small></div>
      ${sub ? `<div class="sub">${esc(sub)}</div>` : ""}
    </div>`);
  }

  const jit = m["icmp.jitter_ms"];
  if (jit) {
    cards.push(`<div class="card">
      <div class="label">Jitter</div>
      <div class="value">${fmt(jit.value, 1)}<small>ms</small></div>
    </div>`);
  }

  const loss = m["icmp.loss_pct"];
  if (loss) cards.push(barCard("Packet Loss", loss.value, ""));

  const sent = m["icmp.sent"];
  const recv = m["icmp.recv"];
  if (sent || recv) {
    cards.push(`<div class="card">
      <div class="label">Packets</div>
      <div class="value">${fmt(recv ? recv.value : null, 0)}<small>/ ${fmt(sent ? sent.value : null, 0)}</small></div>
    </div>`);
  }

  return cards;
}

function summaryCards(m) {
  const cards = [];
  const cpu = m.hrProcessorLoad;
  if (cpu) cards.push(pctCard("CPU Load", cpu.value, cpu.labels && cpu.labels.cores ? `${cpu.labels.cores} core` : ""));
  const memPct = m.hrMemoryUsedPct;
  if (memPct) cards.push(barCard("Memory", memPct.value, `${bytes(m.hrMemoryUsedBytes && m.hrMemoryUsedBytes.value)} / ${bytes(m.hrMemoryTotalBytes && m.hrMemoryTotalBytes.value)}`));
  const diskPct = m.hrDiskUsedPct;
  if (diskPct) cards.push(barCard("Disk", diskPct.value, `${bytes(m.hrDiskUsedBytes && m.hrDiskUsedBytes.value)} / ${bytes(m.hrDiskTotalBytes && m.hrDiskTotalBytes.value)}`));
  const up = m.sysUpTime;
  if (up) cards.push(`<div class="card"><div class="label">Uptime</div><div class="value">${uptime(up.value)}</div></div>`);
  return cards;
}

function renderPanels(m, consumed) {
  const temps = [], fans = [], psu = [], misc = [];
  for (const [name, x] of Object.entries(m)) {
    const n = name.toLowerCase();
    const disp = x.display || friendly(name);
    if (n.includes("temperature")) { consumed.add(name); temps.push(chip(disp, fmt(x.value, 1), "°C")); }
    else if (n.includes("fan")) { consumed.add(name); fans.push(chip(disp, fmt(x.value, 0), n.includes("state") ? "" : "rpm")); }
    else if (n.includes("power") && !n.includes("supply") && !n.includes("psu")) { consumed.add(name); psu.push(chip(disp, fmt(x.value, n.includes("rx") ? 2 : 1), n.includes("rx") ? "dBm" : "")); }
    else if (n.includes("psu") || n.includes("powersupply")) { consumed.add(name); psu.push(chip(disp, x.display_value || fmt(x.value, 0), "")); }
    else if (n.includes("frequency")) { consumed.add(name); misc.push(chip(disp, fmt(x.value, 0), "MHz")); }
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
  if (!rows.length) { wrap.classList.add("hidden"); return; }
  wrap.classList.remove("hidden");
  const body = rows
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, x]) => {
      const labels = x.labels && Object.keys(x.labels).length ? Object.entries(x.labels).map(([k, v]) => `${k}=${v}`).join(", ") : "—";
      return `<tr><td>${esc(x.display || friendly(name))}</td><td class="mono">${esc(x.display_value || fmt(x.value, 2))}</td><td class="mono">${esc(labels)}</td></tr>`;
    })
    .join("");
  $("#other").innerHTML = `<thead><tr><th>Metrik</th><th>Nilai</th><th>Label</th></tr></thead><tbody>${body}</tbody>`;
}

function renderInterfaces(rows) {
  const wrap = $("#iface-wrap");
  if (!rows.length) { wrap.classList.add("hidden"); return; }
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
    body + "</tbody>";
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
  return `<span class="badge ${code === 1 ? "up" : "down"}">${esc(name)}</span>`;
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
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return v.toFixed(i ? 1 : 0) + " " + u[i];
}
function uptime(ticks) {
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

function resetToStep1() {
  hide("step-fail");
  hide("step2");
  show("step1");
  setStatus("");
}
