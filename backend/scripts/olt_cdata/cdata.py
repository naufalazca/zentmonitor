"""Client OLT C-Data (web UI JSON API). stdlib only.

OLT: FD1602S-B1 @ https://160.25.54.18:1005
Semua endpoint: GET/POST /cgi-bin/h.cgi?module=<nama>  -> {"code":0,"data":...}
Auth: POST sys_login {Usrname, Password=md5hex(pw)} -> data.token, lalu kirim
      header `token`. Tidak perlu HTTP Basic.
code 2 = token invalid/expired -> login ulang.

PITFALL: server memotong body di 40960 byte -> JSON rusak (unterminated).
Jadi PageSize maksimal 50, sisanya paginasi. Jangan pakai PageSize=0/200.

Config from env (injected by the poller from the olt_credentials table):
  OLT_HOST (default 160.25.54.18), OLT_PORT (default 1005),
  OLT_USER + OLT_PASS (required), OLT_TIMEOUT (default 10 seconds).

Contract: print {"metrics":[{"metric","value","labels"}]} to stdout; anything
else to stderr with a non-zero exit.
"""
import hashlib
import json
import math
import os
import ssl
import sys
import urllib.parse
import urllib.request

PAGE = 50  # ponytail: 50 = batas aman di bawah truncate 40960B


class Olt:
    def __init__(self, host=None, port=None, user=None, pw=None, timeout=None):
        host = host or os.environ.get("OLT_HOST", "160.25.54.18")
        port = port if port is not None else int(os.environ.get("OLT_PORT", "1005"))
        user = user if user is not None else os.environ.get("OLT_USER", "")
        pw = pw if pw is not None else os.environ.get("OLT_PASS", "")
        timeout = timeout if timeout is not None else float(os.environ.get("OLT_TIMEOUT", "10"))
        if not user or not pw:
            raise RuntimeError("OLT_USER dan OLT_PASS wajib diisi")
        self.base = f"https://{host}:{port}"
        self.user, self.pw, self.timeout = user, pw, timeout
        self.token = None
        self.ctx = ssl._create_unverified_context()  # sertifikat self-signed

    def _raw(self, module, params=None, body=None):
        q = urllib.parse.urlencode(params or {})
        url = f"{self.base}/cgi-bin/h.cgi?module={module}" + (f"&{q}" if q else "")
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data)
        if data:
            req.add_header("Content-Type", "application/json")
        if self.token:
            req.add_header("token", self.token)
        with urllib.request.urlopen(req, timeout=self.timeout, context=self.ctx) as r:
            return json.loads(r.read().decode())

    def call(self, module, params=None, body=None, _retry=True):
        if not self.token:
            self.login()
        r = self._raw(module, params, body)
        if r.get("code") == 2 and _retry:  # token mati -> login sekali lagi
            self.login()
            return self.call(module, params, body, _retry=False)
        if r.get("code") != 0:
            raise RuntimeError(f"{module}: code={r.get('code')} {r.get('description')}")
        return r["data"]

    def login(self):
        self.token = None
        pw = hashlib.md5(self.pw.encode()).hexdigest()
        r = self._raw("sys_login", body={"Usrname": self.user, "Password": pw})
        if r.get("code") != 0:
            raise RuntimeError(f"login gagal: {r.get('description')}")
        self.token = r["data"]["token"]
        return self.token

    def _page(self, module, extra=None):
        out, n = [], 1
        while True:
            p = {"PageSize": PAGE, "PageNumber": n, **(extra or {})}
            d = self.call(module, p)
            out += d.get("list", [])
            if n * PAGE >= d.get("PageTotal", 0):
                return out
            n += 1

    # --- endpoint yang dipakai ---
    def brief(self):        return self.call("sys_onu_brief")            # Total/Register/Online/Active/OnuAlarm
    def onus(self):         return self._page("onu_list_get")            # per ONU: state, sn, profile
    def optical(self):      return self._page("ont_optical_list_get")    # per ONU: Rx/Tx/temp/bias/volt
    def device(self):       return self.call("sys_dev_mng")              # CPU/RAM/temp/uptime
    def alarms(self):       return self._page("sys_alarm_active")        # alarm aktif

    def snapshot(self):
        """Gabungan ONU list + redaman, key (PonId, OnuId).

        Key dinormalisasi ke string: kedua endpoint bisa mengirim PonId/OnuId
        dengan tipe berbeda (mis. int vs string), yang membuat lookup selalu
        meleset dan RxPower kosong.
        """
        opt = {_onu_key(o): o for o in self.optical()}
        rows = []
        for u in self.onus():
            m = opt.get(_onu_key(u), {})
            rows.append({**u, "RxPower": m.get("RxPower"), "TxPower": m.get("TxPower"),
                         "Temperature": m.get("Temperature"), "OltRxPower": m.get("OltRxPower")})
        return {"brief": self.brief(), "device": self.device(),
                "onus": rows, "alarms": self.alarms()}


def _onu_key(row):
    return (str(row.get("PonId", "")), str(row.get("OnuId", "")))


def _num(v):
    """Parse to finite float, or None. Go's json.Unmarshal rejects NaN/Inf."""
    if v is None or isinstance(v, bool):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return f


def _m(metric, value, **labels):
    f = _num(value)
    if f is None:
        return None
    return {"metric": metric, "value": f, "labels": labels}


def _ms_to_s(value):
    """C-DATA sys_dev_mng Uptime is milliseconds; emit seconds."""
    f = _num(value)
    return None if f is None else f / 1000


def build_metrics(s):
    brief, device = s.get("brief") or {}, s.get("device") or {}
    out = []
    scalars = [
        ("olt_cdata_registered_onu", brief.get("Register")),
        ("olt_cdata_online_onu", brief.get("Online")),
        ("olt_cdata_onu_alarm", brief.get("OnuAlarm")),
        ("olt_cdata_cpu_pct", device.get("CpuUsage")),
        ("olt_cdata_ram_pct", device.get("RamUsage")),
        ("olt_cdata_temp_c", device.get("Temp")),
        ("olt_cdata_uptime_s", _ms_to_s(device.get("Uptime"))),
    ]
    for metric, value in scalars:
        m = _m(metric, value)
        if m:
            out.append(m)

    alarms = s.get("alarms") or []
    items = [
        {"name": str(a.get("Name") or ""), "instance": str(a.get("Instance") or "").strip(),
         "level": a.get("Level")}
        for a in alarms if a.get("Name")
    ]
    m = _m("olt_cdata_alarms_active", len(items),
           alarms=json.dumps(items, ensure_ascii=False, separators=(",", ":")))
    if m:
        out.append(m)

    for u in s.get("onus") or []:
        m = _m("olt_cdata_onu_rx_power_dbm", u.get("RxPower"),
               pon_id=str(u.get("PonId")), onu_id=str(u.get("OnuId")),
               onu_name=str(u.get("OnuDesc") or u.get("OnuName") or ""))
        if m:
            out.append(m)
    return out


def main():
    snapshot = Olt().snapshot()
    json.dump({"metrics": build_metrics(snapshot)}, sys.stdout)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception as exc:  # error -> stderr only, exit non-zero
        print(f"olt_cdata: {exc}", file=sys.stderr)
        raise SystemExit(1)
