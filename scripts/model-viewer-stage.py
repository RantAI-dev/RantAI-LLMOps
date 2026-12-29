"""UGM-only Model Viewer verification. Never replaces live services.

Load ~/.config/ugm/portainer.env into child environment; never pass credentials as args.
python3 scripts/model-viewer-stage.py inspect|check|build|stage|smoke
"""
import io
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import tarfile
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BASE = os.environ["PORTAINER_URL"].rstrip("/")
EP = "/api/endpoints/3/docker"
TAG = "rantai-llmops-fe:model-viewer-stage"
FRONTEND = "rantai-model-viewer-stage"
INSPECTOR = "rantai-model-viewer-inspector-stage"
LABELS = {"rantai.purpose": "model-viewer-stage", "owner": "rantai", "feature": "model-viewer"}
CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE


def request(method, path, body=None, token=None, raw=False, timeout=120):
    data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/x-tar" if isinstance(body, bytes) else "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=headers)
    try:
        response = urllib.request.urlopen(req, context=CTX, timeout=timeout)
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")
        # Redact credential environment and any values carried in Docker Env arrays before diagnostics.
        secrets = [v for k, v in os.environ.items() if any(s in k for s in ["PASSWORD", "TOKEN", "SECRET", "KEY", "USER"])]
        if isinstance(body, dict):
            secrets.extend(s.split("=", 1)[1] for s in body.get("Env", []) if "=" in s)
        if token:
            secrets.append(token)
        for secret in sorted(secrets, key=len, reverse=True):
            if len(secret) >= 4:
                detail = detail.replace(secret, "[redacted]")
        raise RuntimeError(f"Portainer HTTP {e.code} for {method} {path.split('?')[0]}: {detail[:600]}") from None
    if raw:
        return response
    b = response.read()
    return json.loads(b) if b else None


request("GET", "/api/status")
TOKEN = request("POST", "/api/auth", {"Username": os.environ["PORTAINER_USER"], "Password": os.environ["PORTAINER_PASSWORD"]})["jwt"]


def call(method, path, body=None, **kw):
    return request(method, EP + path, body, token=TOKEN, **kw)


def inspect():
    live = call("GET", "/containers/rantai-frontend/json")
    containers = call("GET", "/containers/json?all=1")
    print(json.dumps({"liveImage": live["Config"]["Image"], "liveImageId": live["Image"], "envNames": [s.split("=", 1)[0] for s in live["Config"].get("Env", [])], "mounts": [{k: m.get(k) for k in ["Type", "Name", "Destination", "RW"]} for m in live["Mounts"]], "networks": list(live["NetworkSettings"]["Networks"]), "ports": live["NetworkSettings"]["Ports"], "occupiedPorts": sorted({p["PublicPort"] for c in containers for p in c.get("Ports", []) if "PublicPort" in p})}, indent=2))


def context(extra=None):
    names = subprocess.run(["git", "ls-files", "-co", "--exclude-standard", "-z"], cwd=ROOT, capture_output=True, check=True).stdout.decode().split("\0")
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name in sorted(set(names)):
            p = Path(name)
            if not name or p.parts[0] in {"backend", "node_modules", ".next", ".git", "docs", ".github"} or any(s.startswith(".env") for s in p.parts) or p.suffix == ".md" or p.is_absolute() or ".." in p.parts:
                continue
            source = ROOT / p
            if source.is_file() and not source.is_symlink():
                tar.add(source, arcname=name, recursive=False)
        if extra:
            data = extra.encode()
            info = tarfile.TarInfo("Dockerfile.viewer-check")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def build(tag, target=None, dockerfile="Dockerfile.frontend", data=None):
    q = {"t": tag, "dockerfile": dockerfile, "rm": "1"}
    if target:
        q["target"] = target
    response = call("POST", "/build?" + urllib.parse.urlencode(q), data or context(), raw=True, timeout=600)
    log = []
    for line in response:
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if row.get("stream"):
            text = row["stream"].rstrip()
            log.append(text)
            print(text, flush=True)
        if row.get("error") or row.get("errorDetail"):
            raise RuntimeError("UGM image build failed; see build log")
    print("Built", tag, flush=True)


def demux(raw):
    out = bytearray()
    pos = 0
    while pos + 8 <= len(raw):
        size = int.from_bytes(raw[pos + 4:pos + 8], "big")
        out.extend(raw[pos + 8:pos + 8 + size])
        pos += 8 + size
    return out.decode(errors="replace")


def run_check():
    build(TAG + "-deps", "deps")
    dockerfile = f"FROM {TAG}-deps\nRUN apk add --no-cache bash tar\nWORKDIR /app\nCOPY . .\nCMD [\"true\"]\n"
    build(TAG + "-check", dockerfile="Dockerfile.viewer-check", data=context(dockerfile))
    cmd = (
        "NODE_OPTIONS=--experimental-require-module ./node_modules/.bin/vitest run"
        " && ./node_modules/.bin/tsc --noEmit -p tsconfig.json"
        " && ./node_modules/.bin/eslint"
        " src/lib/model-inspector*.ts"
        " src/lib/model-fit*.ts"
        " src/lib/benchmark-leaderboard*.ts"
        " src/lib/traces-analytics*.ts"
        " src/lib/engine-metrics-history.ts"
        " src/app/api/models/inspect/*.ts"
        " src/app/api/evals/leaderboard/*.ts"
        " src/app/api/settings/diagnostics/*.ts"
        " src/app/api/traces/analytics/*.ts"
        " src/app/api/serve/console/*.ts"
        " src/app/api/serve/metrics/*.ts"
        " src/components/ui/echarts-canvas.tsx"
        " src/modules/model-registry/components/model-inspect*.tsx"
        " src/modules/model-registry/components/model-fit-estimator.tsx"
        " src/modules/model-registry/components/model-detail-view.tsx"
        " src/modules/evals/components/benchmark-leaderboard.tsx"
        " src/modules/evals/components/evals-page.tsx"
        " src/modules/settings/components/*.tsx"
        " src/modules/traces/components/*.tsx"
        " src/modules/playground/components/chat-area.tsx"
        " src/modules/playground/components/chat-playground.tsx"
        " src/modules/playground/components/chat-sessions-sidebar.tsx"
        " src/modules/playground/components/session-inspector-drawer.tsx"
        " src/modules/playground/lib/session-inspector*.ts"
        " src/proxy.ts"
        " && node scripts/check-vercel-limits.mjs"
    )
    spec = {"Image": TAG + "-check", "WorkingDir": "/app", "Labels": LABELS, "Cmd": ["sh", "-c", cmd], "HostConfig": {"NetworkMode": "none", "Memory": 3 * 1024**3, "NanoCpus": 2_000_000_000, "RestartPolicy": {"Name": "no"}}}
    cid = call("POST", "/containers/create", spec)["Id"]
    try:
        call("POST", f"/containers/{cid}/start")
        result = call("POST", f"/containers/{cid}/wait?condition=not-running", timeout=600)
        print(demux(call("GET", f"/containers/{cid}/logs?stdout=1&stderr=1&tail=all", raw=True).read()))
        if result["StatusCode"]:
            raise RuntimeError(f"UGM checks exited {result['StatusCode']}")
    finally:
        call("DELETE", f"/containers/{cid}?force=1")


def stage():
    existing = call("GET", "/containers/json?all=1")
    if any(any(n.lstrip("/") in {FRONTEND, INSPECTOR} for n in c["Names"]) for c in existing):
        raise RuntimeError("Dedicated staging name already exists; preserve it. Inspect labels and request explicit recreation.")
    port = int(os.environ.get("MODEL_VIEWER_STAGE_PORT", "3107"))
    if any(p.get("PublicPort") == port for c in existing for p in c.get("Ports", [])):
        raise RuntimeError("Staging port occupied; choose MODEL_VIEWER_STAGE_PORT")
    live = call("GET", "/containers/rantai-frontend/json")
    deployer = call("GET", "/containers/rantai-deployer/json")
    env = dict(s.split("=", 1) for s in live["Config"]["Env"] if "=" in s)
    token = env.get("DEPLOYER_TOKEN") or env.get("DUO_DEPLOYER_TOKEN")
    if not token:
        raise RuntimeError("Live frontend has no deployer token")
    network = next(iter(live["NetworkSettings"]["Networks"]))
    env["MODEL_INSPECT_DEPLOYER_URL"] = f"http://{INSPECTOR}:8097"
    env["MODEL_VIEWER_STAGE_READ_ONLY"] = "1"
    env["RANTAI_DATA_DIR"] = "/data"
    env["DEPLOYER_TOKEN"] = token
    # Source volumes come from current actual containers, never guessed host paths.
    ollama = call("GET", "/containers/ollama/json")
    backend = call("GET", "/containers/rantai-backend/json")
    def volume(container, destination):
        matches = [m["Name"] for m in container["Mounts"] if m["Type"] == "volume" and m["Destination"] == destination]
        if len(matches) != 1:
            raise RuntimeError("Expected model named-volume mount missing")
        return matches[0]
    binds = [volume(ollama, "/root/.ollama") + ":/inspect/ollama:ro", volume(backend, "/root/.transformerlab") + ":/inspect/tl:ro"]
    # Optional HF named cache; inspect actual running/stopped vLLM mount configuration.
    for c in existing:
        if any(n.startswith("/rantai-vllm") for n in c["Names"]):
            vllm = call("GET", f"/containers/{c['Id']}/json")
            binds.append(volume(vllm, "/root/.cache/huggingface") + ":/inspect/hf:ro")
            break
    spec = {"Image": TAG, "User": "0", "Cmd": ["node", "deployer/deployer.cjs"], "Env": ["DEPLOYER_TOKEN=" + token], "Labels": LABELS, "HostConfig": {"NetworkMode": network, "Binds": binds, "ReadonlyRootfs": True, "Memory": 768 * 1024**2, "NanoCpus": 1_000_000_000, "SecurityOpt": ["no-new-privileges"], "RestartPolicy": {"Name": "no"}}}
    # No Docker socket in staging inspector: no engine management possible.
    cid = call("POST", "/containers/create?name=" + INSPECTOR, spec)["Id"]
    call("POST", f"/containers/{cid}/start")
    spec = {"Image": TAG, "Env": [f"{k}={v}" for k, v in env.items()], "Labels": LABELS, "ExposedPorts": {"3000/tcp": {}}, "HostConfig": {"NetworkMode": network, "Binds": ["rantai-model-viewer-stage-data:/data"], "PortBindings": {"3000/tcp": [{"HostPort": str(port)}]}, "Memory": 1024**3, "NanoCpus": 2_000_000_000, "RestartPolicy": {"Name": "no"}}}
    cid = call("POST", "/containers/create?name=" + FRONTEND, spec)["Id"]
    call("POST", f"/containers/{cid}/start")
    print(json.dumps({"frontend": FRONTEND, "inspector": INSPECTOR, "port": port, "liveImageUnchanged": live["Image"], "isolatedData": "rantai-model-viewer-stage-data", "inspectorMounts": binds, "deployerSocketMounted": False}))


def smoke():
    script = (ROOT / "scripts/model-viewer-smoke.mjs").read_text()
    result = call("POST", f"/containers/{FRONTEND}/exec", {"Cmd": ["node", "--input-type=module", "-e", script], "AttachStdout": True, "AttachStderr": True})
    raw = call("POST", f"/exec/{result['Id']}/start", {"Detach": False, "Tty": False}, raw=True).read()
    print(demux(raw))
    if call("GET", f"/exec/{result['Id']}/json")["ExitCode"]:
        raise RuntimeError("Staging smoke failed")


def exec_json(container, script, args=None):
    result = call("POST", f"/containers/{container}/exec", {"Cmd": ["node", "--input-type=module", "-e", script, *(args or [])], "AttachStdout": True, "AttachStderr": True})
    output = demux(call("POST", f"/exec/{result['Id']}/start", {"Detach": False, "Tty": False}, raw=True).read())
    if call("GET", f"/exec/{result['Id']}/json")["ExitCode"]:
        raise RuntimeError("Independent artifact oracle failed (output withheld to avoid paths/secrets)")
    return json.loads(output)


def evidence():
    # Resolve actual saved speech model through authenticated BFF; keep its path in process memory only.
    model = exec_json(FRONTEND, '''import {createHash} from 'node:crypto'; import {hostname} from 'node:os';
const token=createHash('sha256').update(`rantai::${process.env.AUTH_SECRET||'rantai-default-secret'}::${process.env.APP_PASSWORD}`).digest('hex');
const base=`http://${hostname()}:3000`; const headers={Cookie:`rantai_auth=${token}`};
const rows=await (await fetch(base+'/api/serve/speech/models',{headers})).json();
const m=rows.models.find(m=>m.jobId==='95322c02-e31f-46fa-8799-ed1c742de7dc'); if(!m?.path) throw Error('model missing');
const modelId='speech-ft-'+m.jobId; const summary=await (await fetch(base+'/api/models/inspect?'+new URLSearchParams({modelId}),{headers})).json();
console.log(JSON.stringify({path:m.path,count:summary.tensorCount}));''')
    if not model["path"].startswith("/root/.transformerlab/"):
        raise RuntimeError("Oracle source is outside TL volume")
    script = '''import assert from 'node:assert/strict'; import {open,readFile,readdir} from 'node:fs/promises';
const root='/inspect/ollama/models/';
const manifest=JSON.parse(await readFile(root+'manifests/hf.co/aisingapore/Nemotron-SEA-LION-v5-E4B-GGUF/Q8_0','utf8'));
const digest=manifest.layers.find(l=>l.mediaType==='application/vnd.ollama.image.model').digest; assert.match(digest,/^sha256:[a-f0-9]{64}$/);
const gg=await open(root+'blobs/'+digest.replace(':','-'),'r'); const prefix=Buffer.alloc(24); await gg.read(prefix,0,24,0); await gg.close();
assert.equal(prefix.subarray(0,4).toString(),'GGUF'); assert.equal(prefix.readBigUInt64LE(8),BigInt(720));
const dir=process.argv[1]; assert.ok(dir.startsWith('/inspect/tl/')); const file=(await readdir(dir)).find(n=>n.endsWith('.safetensors')); assert.ok(file);
const st=await open(dir+'/'+file,'r'); const size=Buffer.alloc(8); await st.read(size,0,8,0); const len=Number(size.readBigUInt64LE()); assert.ok(len>0&&len<=33554432);
const header=Buffer.alloc(len); await st.read(header,0,len,8); await st.close(); const entries=Object.entries(JSON.parse(header)).filter(([k])=>k!=='__metadata__'); assert.equal(entries.length,Number(process.argv[2]));
console.log(JSON.stringify({independentGGUFCount:720,independentSafeTensorsCount:entries.length,firstSafeTensorsShape:entries[0][1].shape,reader:'independent native fs + fixed binary prefix / JSON header, no model imports or payload load'}));'''
    print(json.dumps(exec_json(INSPECTOR, script, [model["path"].replace("/root/.transformerlab/", "/inspect/tl/", 1), str(model["count"])])))
    config = call("GET", f"/containers/{INSPECTOR}/json")
    stats = call("GET", f"/containers/{INSPECTOR}/stats?stream=false")
    print(json.dumps({"inspectorImage": config["Image"], "memoryUsageBytes": stats.get("memory_stats", {}).get("usage"), "memoryPeakBytes": stats.get("memory_stats", {}).get("max_usage"), "cpuTotalNanoseconds": stats.get("cpu_stats", {}).get("cpu_usage", {}).get("total_usage"), "memoryCapBytes": config["HostConfig"]["Memory"], "nanoCpus": config["HostConfig"]["NanoCpus"], "deviceRequests": config["HostConfig"].get("DeviceRequests"), "modelMountsReadOnly": all(not m["RW"] for m in config["Mounts"] if m["Destination"].startswith("/inspect/"))}))


def tile_evidence():
    # Independent native F32/Q8_0 oracle, not inspector decoder. Keep catalog paths in memory.
    records = exec_json(FRONTEND, '''import assert from 'node:assert/strict'; import {createHash} from 'node:crypto'; import {hostname} from 'node:os';
const cookie=createHash('sha256').update(`rantai::${process.env.AUTH_SECRET||'rantai-default-secret'}::${process.env.APP_PASSWORD}`).digest('hex'); const base=`http://${hostname()}:3000`; const headers={Cookie:`rantai_auth=${cookie}`};
async function get(modelId,opts={}){const r=await fetch(base+'/api/models/inspect?'+new URLSearchParams({modelId,...opts}),{headers});assert.equal(r.status,200);return r.json();}
const speech=await(await fetch(base+'/api/serve/speech/models',{headers})).json();const m=speech.models.find(m=>m.jobId==='95322c02-e31f-46fa-8799-ed1c742de7dc');assert.ok(m?.path?.startsWith('/root/.transformerlab/'));
const out=[];for(const [modelId,tensor,coords,path] of [['speech-ft-'+m.jobId,'decoder.conv_post.weight',{row:'1',col:'2',rows:'3',cols:'3'},m.path],['hf.co/aisingapore/Nemotron-SEA-LION-v5-E4B-GGUF:Q8_0','blk.0.attn_k.weight',{row:'2',col:'30',rows:'3',cols:'4'},null]]){const s=await get(modelId);const tile=await get(modelId,{action:'tile',artifactId:s.selected,inspectionId:s.inspectionId,tensor,plane:'0',...coords});out.push({modelId,path,tensor:tile.tensor,tile:tile.tile});}console.log(JSON.stringify(out));''')
    for record in records:
        if record["path"]:
            record["path"] = record["path"].replace("/root/.transformerlab/", "/inspect/tl/", 1)
        result = exec_json(INSPECTOR, '''import assert from 'node:assert/strict';import {open,readFile,readdir} from 'node:fs/promises';
const r=JSON.parse(process.argv[1]);let path=r.path;let offset;let width;let height;let dtype;
if(path){assert.ok(path.startsWith('/inspect/tl/'));if(!path.endsWith('.safetensors'))path+='/'+(await readdir(path)).find(n=>n.endsWith('.safetensors'));const f=await open(path,'r');const b=Buffer.alloc(8);await f.read(b,0,8,0);const n=Number(b.readBigUInt64LE());assert.ok(n<33554432);const h=Buffer.alloc(n);await f.read(h,0,n,8);await f.close();const t=JSON.parse(h)[r.tensor.name];assert.ok(t);offset=8+n+t.data_offsets[0];width=t.shape.at(-1)||1;height=t.shape.at(-2)||1;dtype=t.dtype;assert.equal(dtype,'F32');}
else{const root='/inspect/ollama/models/';const m=JSON.parse(await readFile(root+'manifests/hf.co/aisingapore/Nemotron-SEA-LION-v5-E4B-GGUF/Q8_0','utf8'));const digest=m.layers.find(l=>l.mediaType==='application/vnd.ollama.image.model').digest;assert.match(digest,/^sha256:[a-f0-9]{64}$/);path=root+'blobs/'+digest.replace(':','-');offset=Number(r.tensor.offset);width=Number(r.tensor.shape[0]);height=Number(r.tensor.shape[1]||1);dtype=r.tensor.dtype;assert.equal(dtype,'Q8_0');}
const f=await open(path,'r');const expected=[];let bytes=0;for(let row=0;row<r.tile.rows;row++)for(let col=0;col<r.tile.cols;col++){const logical=Number(r.tile.plane)*height*width+(Number(r.tile.row)+row)*width+Number(r.tile.col)+col;assert.ok(Number.isSafeInteger(logical));const b=Buffer.alloc(dtype==='F32'?4:34);await f.read(b,0,b.length,offset+(dtype==='F32'?logical*4:Math.floor(logical/32)*34));bytes+=b.length;if(dtype==='F32')expected.push(b.readFloatLE());else{const h=b.readUInt16LE();const sign=h&32768?-1:1;const exp=(h>>>10)&31;const frac=h&1023;assert.notEqual(exp,31);const scale=sign*(exp===0?frac*Math.pow(2,-24):(1+frac/1024)*Math.pow(2,exp-15));expected.push(scale*b.readInt8(2+logical%32));}}await f.close();assert.deepEqual(r.tile.values,expected);console.log(JSON.stringify({modelId:r.modelId,tensor:r.tensor.name,dtype,cells:expected.length,coordinates:{plane:r.tile.plane,row:r.tile.row,col:r.tile.col,rows:r.tile.rows,cols:r.tile.cols},independentNativeValuesMatch:true,oracleReadBytes:bytes,oracle:dtype==='F32'?'independent SafeTensors header offsets and native float reads':'API-declared GGUF tensor offset, independent physical-block addressing and fp16/int8 decode'}));''', [json.dumps(record)])
        print(json.dumps(result))


action = sys.argv[1] if len(sys.argv) > 1 else "inspect"
if action == "inspect":
    inspect()
elif action == "check":
    run_check()
elif action == "build":
    build(TAG, "runner")
elif action == "stage":
    stage()
elif action == "smoke":
    smoke()
elif action == "evidence":
    evidence()
elif action == "tile-evidence":
    tile_evidence()
elif action == "browser-auth":
    stage_config = call("GET", f"/containers/{FRONTEND}/json")
    values = dict(s.split("=", 1) for s in stage_config["Config"]["Env"] if "=" in s)
    path = "/tmp/opencode/model-viewer-login.json"
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"password": values["APP_PASSWORD"]}, f)
    print("Temporary owner-only login payload saved; upload only to staging login, then delete:", path)
elif action == "recreate":
    # Only this feature's exact two labelled containers. Live image never touched.
    for name in [FRONTEND, INSPECTOR]:
        current = call("GET", f"/containers/{name}/json")
        if any(current["Config"].get("Labels", {}).get(k) != v for k, v in LABELS.items()):
            raise RuntimeError("Refusing recreation: feature ownership labels differ")
    for name in [FRONTEND, INSPECTOR]:
        call("POST", f"/containers/{name}/stop?t=10")
        call("DELETE", f"/containers/{name}")
    stage()
else:
    raise SystemExit("Unknown action")
