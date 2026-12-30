"""
Local server for the Sierra Highway Status web app (I-80, US-50, SR-88 + SR-89).
Provides 100% API parity with the Vercel Serverless Functions in /api/:
  - /api/health  (and /proxy/health) : health check & feature flags
  - /api/hls     (and /proxy/hls)    : proxies Caltrans wzmedia.dot.ca.gov HLS streams
  - /api/roads   (and /proxy/roads)  : live Caltrans CHIN bulletins (80, 267, 89, 28, 50, 88)
  - /api/updates                     : live CHP CAD XML (TKCC, SACC, STCC) + optional X API v2
"""

import concurrent.futures
import datetime
import http.server
import json
import os
import re
import socket
import socketserver
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8180"))
DIRECTORY = os.path.dirname(os.path.abspath(__file__))
ALLOWED_HLS_HOSTS = {"wzmedia.dot.ca.gov"}
CHP_XML_URL = "https://media.chp.ca.gov/sa_xml/sa.xml"
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

I80_KEYWORD_RE = re.compile(
    r"\b(i-?80|hwy\s*80|80\s*(eb|wb)\b|sr-?267|sr-?28|267|colfax|gold\s*run|alta|baxter|"
    r"drum|whitmore|blue\s*canyon|emigrant|nyack|yuba\s*gap|cisco|kingvale|soda\s*springs|"
    r"donner|castle\s*peak|truckee|northstar|brockway|kings\s*beach|tahoe\s*city|"
    r"dollar\s*hill|olympic\s*valley|applegate)\b",
    re.I,
)
US50_KEYWORD_RE = re.compile(
    r"\b(us-?\s*50|hwy\s*50|50\s*(eb|wb|e|w)\b|(eb|wb)\s*50\b|50\s*r[123]\b|placerville|camino|"
    r"pollock\s*pines|sly\s*park|fresh\s*pond|riverton|ice\s*house|kyburz|sand\s*fl?t|"
    r"fred'?s\s*place|wright'?s\s*lake|strawberry|twin\s*bridges|sierra[\s-]at[\s-]tahoe|"
    r"echo\s*summit|meyers|pioneer\s*tr|south\s*lake|heavenly|ski\s*run|stateline|sawmill|"
    r"christmas\s*valley|luther\s*pass)\b",
    re.I,
)
SR88_KEYWORD_RE = re.compile(
    r"\b(sr-?\s*88|hwy\s*88|88\s*(eb|wb|e|w|r[123])\b|(eb|wb)\s*88\b|jackson|pine\s*grove|"
    r"red\s*corral|buckhorn|shake\s*ridge|panther\s*creek|dew\s*drop|dewdrop|cook'?s\s*station|"
    r"ham'?s\s*station|lumber\s*yard|peddler|iron\s*m(?:t|tn)|silver\s*lake|martin\s*meadow|"
    r"carson\s*spur|kirkwood|caples\s*lake|carson\s*pass|red\s*lake|pickett'?s?\s*jct|"
    r"hope\s*valley|woodfords|luther\s*pass)\b",
    re.I,
)
SR89_LUTHER_RE = re.compile(
    r"\b(luther\s*pass|christmas\s*valley|pickett'?s?\s*jct|meyers.*89|89.*meyers|89.*88|88.*89)\b",
    re.I,
)
OUT_GLOBAL_RE = re.compile(
    r"\b(bay\s*bridge|san\s*francisco|solano|shasta|mccloud|siskiyou|plumas|sattley|sierraville|"
    r"woodland|north\s*sac|south\s*sac|west\s*sac|east\s*sac|norwood|madison|causeway|"
    r"richards\s*blvd|mather\s*field|sunrise\s*blvd|zinfandel|harbor\s*blvd|26th\s*st|"
    r"sr-?4\b|big\s*trees|mt\s*reba|arnold|monitor\s*pass|emerald\s*bay|bliss\s*state|"
    r"bliss\s*park|ebrights|marysville|sr-?20|sr-?99|i-?5\b)\b",
    re.I,
)
TRUCK_ONLY_RE = re.compile(
    r"\b(tractor-semitrailer|semi'?s|big\s*rig|double\s*trailer|commercial\s*(veh|truck)|"
    r"trucks?\s*(being\s*turned|screened|(?:at\s+)?maximum|max|prohibited|brake\s*check|to\s*be\s*turned)|permit\s*loads?)\b",
    re.I,
)

_cache_lock = threading.Lock()
_hls_cache = {}
_roads_cache = {"expires_at": 0.0, "payload": None}
_updates_cache = {"expires_at": 0.0, "payload": None}


def _clean_roads_html(html_text):
    match = re.search(r"This highway information.*?(?=-->|$)", html_text, flags=re.S | re.I)
    chunk = match.group(0) if match else html_text
    chunk = re.sub(r"<br\s*/?>", "\n", chunk, flags=re.I)
    chunk = re.sub(r"</p>|</div>|</h\d>", "\n", chunk, flags=re.I)
    chunk = re.sub(r"<[^>]+>", "", chunk)
    chunk = chunk.replace("&#160;", " ").replace("&nbsp;", " ").replace("&amp;", "&")
    lines = [re.sub(r"\s+", " ", line).strip() for line in chunk.splitlines()]
    return [line for line in lines if line and not set(line) <= {"-"}]


def _fetch_single_road(route_num):
    url = f"https://roads.dot.ca.gov/roadscell.php?roadnumber={route_num}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html"})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
        lines = _clean_roads_html(raw)
        reported_at = lines[0] if lines and lines[0].lower().startswith("this highway") else ""
        body_lines = lines[1:] if reported_at else lines
        return {"route": route_num, "ok": True, "reportedAt": reported_at, "lines": body_lines}
    except Exception as exc:
        return {"route": route_num, "ok": False, "error": str(exc), "lines": []}


def fetch_corridor_roads():
    now = time.time()
    with _cache_lock:
        if _roads_cache["payload"] is not None and now < _roads_cache["expires_at"]:
            return _roads_cache["payload"]

    routes = ["80", "267", "89", "28", "50", "88"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_fetch_single_road, routes))

    payload = {"fetchedAt": int(now * 1000), "routes": {item["route"]: item for item in results}}
    encoded = json.dumps(payload).encode("utf-8")
    with _cache_lock:
        _roads_cache["payload"] = encoded
        _roads_cache["expires_at"] = now + 50.0
    return encoded


def _unquote(val):
    return (val or "").strip().strip('"').strip()


def _parse_chp_epoch(ts_str):
    clean = re.sub(r"\s+", " ", _unquote(ts_str))
    try:
        dt = datetime.datetime.strptime(clean, "%b %d %Y %I:%M%p")
        dt = dt.replace(tzinfo=datetime.timezone(datetime.timedelta(hours=-8)))
        return int(dt.timestamp() * 1000)
    except Exception:
        return 0


def _classify_corridors(text, area=""):
    if OUT_GLOBAL_RE.search(text):
        return []
    corridors = []
    if I80_KEYWORD_RE.search(text) and not re.search(
        r"\b(us-?\s*50|hwy\s*50|sr-?\s*88|hwy\s*88|carson\s*pass|carson\s*spur|luther\s*pass|echo\s*summit|meyers|placerville|kirkwood)\b",
        text,
        re.I,
    ):
        corridors.append("i80")
    if US50_KEYWORD_RE.search(text) and not re.search(
        r"\b(i-?80|hwy\s*80|sr-?267|donner|kingvale|colfax|truckee|sr-?\s*88|hwy\s*88|carson\s*spur|dew\s*drop|pine\s*grove)\b",
        text,
        re.I,
    ):
        corridors.append("us50")
    if SR88_KEYWORD_RE.search(text) and not re.search(
        r"\b(i-?80|hwy\s*80|sr-?267|donner|kingvale|colfax|truckee|us-?\s*50|hwy\s*50|echo\s*summit|placerville)\b",
        text,
        re.I,
    ):
        corridors.append("sr88")

    if SR89_LUTHER_RE.search(text) or re.search(r"\bcarson\s*pass\b", text, re.I):
        if "us50" not in corridors:
            corridors.append("us50")
        if "sr88" not in corridors:
            corridors.append("sr88")

    if not corridors and re.search(r"\b(sr-?89|89s|89n)\b", text, re.I):
        ctx = f"{area} {text}"
        if re.search(r"truckee|olympic|tahoe\s*city|squaw|alpine\s*meadows", ctx, re.I):
            corridors.append("i80")
        elif re.search(r"south\s*lake|meyers|alpine|woodfords|luther", ctx, re.I):
            corridors.extend(["us50", "sr88"])

    return corridors


def _chp_meta_for(area, corridors):
    a = (area or "").lower()
    if "placerville" in a:
        return "CHP Placerville CAD", "@CHPPlacerville"
    if "south lake" in a:
        return "CHP South Lake CAD", "@CHPSouthLake"
    if "amador" in a or "san andreas" in a:
        return "CHP Amador CAD", "CHP Amador (CAD)"
    if "gold run" in a:
        return "CHP Gold Run CAD", "@CHP_Truckee"
    if "sr88" in corridors and "i80" not in corridors:
        return "CHP Amador / SLT CAD", "@CHPSouthLake"
    if "us50" in corridors and "i80" not in corridors:
        return "CHP South Lake / PVL CAD", "@CHPSouthLake"
    return "CHP Truckee CAD", "@CHP_Truckee"


def _fetch_chp_updates():
    req = urllib.request.Request(CHP_XML_URL, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=9) as resp:
            raw = resp.read()
        root = ET.fromstring(raw)
        items = []
        dedupe = set()

        for center in root.findall("Center"):
            for dispatch in center.findall("Dispatch"):
                disp_id = (dispatch.attrib.get("ID") or "").upper()
                if disp_id not in ("TKCC", "SACC", "STCC"):
                    continue

                for log in dispatch.findall("Log"):
                    log_id = log.attrib.get("ID", "")
                    log_time = _unquote(log.findtext("LogTime"))
                    log_type = _unquote(log.findtext("LogType"))
                    location = _unquote(log.findtext("Location"))
                    loc_desc = _unquote(log.findtext("LocationDesc"))
                    area = _unquote(log.findtext("Area"))

                    details = []
                    ld_el = log.find("LogDetails")
                    if ld_el is not None:
                        for d_el in ld_el.findall("details"):
                            d_time = _unquote(d_el.findtext("DetailTime"))
                            d_text = _unquote(d_el.findtext("IncidentDetail"))
                            d_text = re.sub(r"^\[\d+\]\s*", "", d_text)
                            d_text = re.sub(r"^\[Notification\]\s*\[CHP\]-?", "", d_text, flags=re.I)
                            d_text = d_text.lstrip("^").strip()
                            if d_text:
                                details.append({
                                    "time": d_time,
                                    "epoch": _parse_chp_epoch(d_time),
                                    "text": d_text,
                                })

                    is_master = bool(
                        re.search(r"\*\*\d+/\d+\s+(CHAINS|CLOSURES)\*\*", loc_desc, re.I)
                        or re.search(r"\*\*\*\s*PVL", loc_desc, re.I)
                        or re.search(r"3031 Lo Hi Way|2063 Hopi Ave|10475 Pioneer Trl|Amador\s*/\s*Calaveras", location, re.I)
                    )

                    if is_master:
                        for d in details:
                            if re.search(r"^OLD HWY 40\b|PV#\s*\d+|BM\s*\d+", d["text"], re.I):
                                continue
                            corridors = _classify_corridors(d["text"], area)
                            if not corridors:
                                continue
                            norm_key = ",".join(corridors) + "|" + re.sub(r"[^a-z0-9]+", "", d["text"].lower())[:38]
                            if norm_key in dedupe:
                                continue
                            dedupe.add(norm_key)

                            src_label, handle = _chp_meta_for(area, corridors)
                            items.append({
                                "id": f"chp-{log_id}-{d['epoch']}-{d['text'][:14]}",
                                "corridors": corridors,
                                "source": "chp",
                                "sourceLabel": src_label,
                                "handle": handle,
                                "category": "closure" if re.search(r"closed|closure|holding\s*traf", f"{log_type} {d['text']}", re.I) else "chains",
                                "isTruckOnly": bool(TRUCK_ONLY_RE.search(d["text"])),
                                "title": f"{re.sub(r'^[^-]+-', '', log_type)} · {area or disp_id}",
                                "text": d["text"],
                                "timestamp": d["time"] or log_time,
                                "epoch": d["epoch"] or _parse_chp_epoch(log_time),
                                "url": "https://cad.chp.ca.gov/",
                            })
                        continue

                    if log_type.lower() == "snow information" and not details:
                        continue
                    if re.search(r"CALTRANS YARD|MEYERS CAL TRANS", loc_desc, re.I) and not details:
                        continue

                    if re.search(r"north\s*sac|south\s*sac|east\s*sac|woodland|sacramento|west\s*sac|davis|dixon|vacaville|stockton|tracy|modesto", area, re.I):
                        continue

                    incident_text = f"{location} {loc_desc} " + " ".join(d["text"] for d in details)
                    combined = f"{area} {incident_text}"
                    if OUT_GLOBAL_RE.search(f"{location} {loc_desc}"):
                        continue

                    corridors = _classify_corridors(incident_text, area)
                    if not corridors:
                        continue

                    if disp_id == "SACC" and "us50" in corridors and re.search(
                        r"bass\s*lake|latrobe|sophia|green\s*valley|el\s*dorado\s*hills|cameron\s*park|shingle\s*springs", combined, re.I
                    ):
                        continue
                    if disp_id == "SACC" and "i80" in corridors and not re.search(
                        r"colfax|gold\s*run|applegate|baxter|whitmore|blue\s*canyon|kingvale|nyack|emigrant|cisco|soda\s*springs|donner", combined, re.I
                    ):
                        continue

                    useful = [
                        d for d in details
                        if not OUT_GLOBAL_RE.search(d["text"])
                        and not re.search(r"PV#\s*\d+|BM\s*\d+", d["text"], re.I)
                    ][:2]
                    latest_epoch = useful[0]["epoch"] if useful else _parse_chp_epoch(log_time)
                    latest_time = useful[0]["time"] if useful else log_time
                    clean_type = re.sub(r"^\d+-", "", log_type)
                    loc_part = f"{location} ({loc_desc})" if (loc_desc and not loc_desc.startswith("**")) else location
                    summary = f"{loc_part} — " + " · ".join(n["text"] for n in useful) if useful else loc_part

                    src_label, handle = _chp_meta_for(area, corridors)
                    items.append({
                        "id": f"chp-{log_id}",
                        "corridors": corridors,
                        "source": "chp",
                        "sourceLabel": src_label,
                        "handle": handle,
                        "category": (
                            "closure" if "closure" in log_type.lower()
                            else "incident" if re.search(r"collision|spinout|hazard|slide", log_type, re.I)
                            else "snow"
                        ),
                        "isTruckOnly": bool(TRUCK_ONLY_RE.search(summary)),
                        "title": clean_type,
                        "text": summary,
                        "timestamp": latest_time,
                        "epoch": latest_epoch,
                        "url": "https://cad.chp.ca.gov/",
                    })

        return True, items
    except Exception:
        return False, []


def _fetch_x_updates():
    token = os.environ.get("X_BEARER_TOKEN", "").strip()
    if not token:
        return False, []
    q = urllib.parse.quote(
        "(from:CHP_Truckee OR from:CHPPlacerville OR from:CHPSouthLake OR from:CaltransDist3 OR from:CaltransDist10) -is:retweet"
    )
    url = (
        f"https://api.x.com/2/tweets/search/recent?query={q}&max_results=30"
        "&tweet.fields=created_at,author_id&expansions=author_id&user.fields=username,name"
    )
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=7) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        users = {u["id"]: u for u in data.get("includes", {}).get("users", [])}
        items = []
        for tw in data.get("data", []):
            text = tw.get("text", "")
            user = users.get(tw.get("author_id"), {})
            username = user.get("username", "CaltransDist3")
            u_low = username.lower()
            area_hint = "Placerville" if "placerville" in u_low else "South Lake" if "southlake" in u_low else ""
            corridors = _classify_corridors(text, area_hint)
            if not corridors:
                continue
            is_chp = "chp" in u_low
            created = tw.get("created_at", "")
            try:
                epoch = int(datetime.datetime.fromisoformat(created.replace("Z", "+00:00")).timestamp() * 1000)
            except Exception:
                epoch = 0
            items.append({
                "id": f"x-{tw.get('id')}",
                "corridors": corridors,
                "source": "chp_x" if is_chp else "caltrans_x",
                "sourceLabel": f"{user.get('name', username)} (X)",
                "handle": f"@{username}",
                "category": "closure" if re.search(r"closed|closure", text, re.I) else "chains" if re.search(r"chain|r-?[123]", text, re.I) else "social",
                "isTruckOnly": bool(TRUCK_ONLY_RE.search(text)),
                "title": f"@{username}",
                "text": text,
                "timestamp": created,
                "epoch": epoch,
                "url": f"https://x.com/{username}/status/{tw.get('id')}",
            })
        return True, items
    except Exception:
        return True, []


def fetch_corridor_updates():
    now = time.time()
    with _cache_lock:
        if _updates_cache["payload"] is not None and now < _updates_cache["expires_at"]:
            return _updates_cache["payload"]

    chp_ok, chp_items = _fetch_chp_updates()
    x_configured, x_items = _fetch_x_updates()
    combined = sorted(x_items + chp_items, key=lambda item: item.get("epoch", 0), reverse=True)[:60]

    payload = {
        "fetchedAt": int(now * 1000),
        "xApiConfigured": x_configured,
        "chpOk": chp_ok,
        "items": combined,
    }
    encoded = json.dumps(payload).encode("utf-8")
    with _cache_lock:
        _updates_cache["payload"] = encoded
        _updates_cache["expires_at"] = now + 45.0
    return encoded


def fetch_hls_with_retry(target_url):
    now = time.time()
    with _cache_lock:
        cached = _hls_cache.get(target_url)
        if cached and now < cached[0]:
            return cached[1], cached[2]
        if len(_hls_cache) > 120:
            for k in [k for k, v in _hls_cache.items() if v[0] <= now]:
                _hls_cache.pop(k, None)

    last_err = None
    for attempt in range(3):
        req = urllib.request.Request(target_url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                content_type = resp.headers.get("Content-Type", "application/octet-stream")
                data = resp.read()
            ttl = 1.8 if target_url.endswith(".m3u8") else 6.0
            with _cache_lock:
                _hls_cache[target_url] = (time.time() + ttl, content_type, data)
            return content_type, data
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code in (403, 429, 500, 502, 503, 504) and attempt < 2:
                time.sleep(0.32 * (attempt + 1))
                continue
            raise
        except Exception as exc:
            last_err = exc
            if attempt < 2:
                time.sleep(0.25 * (attempt + 1))
                continue
            raise
    raise last_err


class CorridorHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_HEAD(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/api/health", "/proxy/health"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            return
        super().do_HEAD()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/api/health", "/proxy/health"):
            body = json.dumps({
                "ok": True,
                "runtime": "local-python",
                "xApiConfigured": bool(os.environ.get("X_BEARER_TOKEN")),
            }).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path in ("/api/roads", "/proxy/roads"):
            self._send_json_bytes(fetch_corridor_roads)
            return

        if parsed.path == "/api/updates":
            self._send_json_bytes(fetch_corridor_updates)
            return

        if parsed.path in ("/api/hls", "/proxy/hls"):
            self.handle_hls_proxy(parsed.query)
            return

        super().do_GET()

    def _send_json_bytes(self, loader_fn):
        try:
            body = loader_fn()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)
        except Exception as exc:
            self.send_error(502, f"Upstream fetch failed: {exc}")

    def handle_hls_proxy(self, query_str):
        params = urllib.parse.parse_qs(query_str)
        target_url = (params.get("url") or [""])[0]
        target = urllib.parse.urlparse(target_url)

        if target.scheme != "https" or target.hostname not in ALLOWED_HLS_HOSTS:
            self.send_error(403, "Only Caltrans wzmedia.dot.ca.gov HLS streams are allowed.")
            return

        try:
            content_type, data = fetch_hls_with_retry(target_url)
            if target.path.endswith(".m3u8") or "mpegurl" in content_type.lower():
                text = data.decode("utf-8", errors="replace")
                rewritten_lines = []
                for line in text.splitlines():
                    stripped = line.strip()
                    if stripped and not stripped.startswith("#"):
                        abs_url = urllib.parse.urljoin(target_url, stripped)
                        rewritten_lines.append("/api/hls?url=" + urllib.parse.quote(abs_url, safe=""))
                    else:
                        rewritten_lines.append(line)
                data = ("\n".join(rewritten_lines) + "\n").encode("utf-8")
                content_type = "application/vnd.apple.mpegurl"

            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(data)
        except urllib.error.HTTPError as exc:
            self.send_error(exc.code, f"Upstream Caltrans stream error: {exc.reason}")
        except Exception as exc:
            self.send_error(502, f"Proxy fetch failed: {exc}")

    def log_message(self, format, *args):
        pass


class ThreadedTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def get_lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("1.1.1.1", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


if __name__ == "__main__":
    lan_ip = get_lan_ip()
    hostname = socket.gethostname()
    with ThreadedTCPServer((HOST, PORT), CorridorHandler) as httpd:
        print(f"Sierra Highway Status server listening on {HOST}:{PORT}")
        print(f"  This PC:      http://localhost:{PORT}/")
        print(f"  Home Network: http://{lan_ip}:{PORT}/")
        print(f"  Hostname:     http://{hostname}:{PORT}/")
        httpd.serve_forever()
