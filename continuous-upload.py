import argparse
import hashlib
import http.client
import json
import os
import secrets
import time
from pathlib import Path
import urllib.request

SIZE = 8_000_000_000
CHUNK = bytes(4 * 1024 * 1024)
key = os.environ['PIXELDRAIN_API_KEY'].strip()
worker = int(os.environ['WORKER_INDEX'])
parser = argparse.ArgumentParser()
parser.add_argument('--once', action='store_true')
args = parser.parse_args()
out = Path('results')
out.mkdir(exist_ok=True)
manifest = out / ('worker-' + str(worker) + '.jsonl')

def emit(record):
    line = json.dumps(record)
    with manifest.open('a') as f:
        f.write(line + '\n')
        f.flush()
        os.fsync(f.fileno())
    print(line, flush=True)

def info(file_id):
    req = urllib.request.Request('https://pixeldrain.dev/api/file/' + file_id + '/info', headers={'Authorization': 'Bearer ' + key})
    with urllib.request.urlopen(req, timeout=120) as res:
        return json.load(res)

def upload():
    name = secrets.token_hex(8)
    conn = http.client.HTTPSConnection('pixeldrain.dev', timeout=300)
    conn.connect()
    started = time.time()
    conn.putrequest('PUT', '/api/file/' + name)
    conn.putheader('Authorization', 'Bearer ' + key)
    conn.putheader('Content-Type', 'application/octet-stream')
    conn.putheader('Content-Length', str(SIZE))
    conn.endheaders()
    digest = hashlib.sha256()
    sent = 0
    last = time.monotonic()
    print('Starting worker=' + str(worker) + ' name=' + name + ' bytes=' + str(SIZE), flush=True)
    while sent < SIZE:
        chunk = CHUNK if SIZE - sent >= len(CHUNK) else CHUNK[:SIZE - sent]
        conn.send(chunk)
        digest.update(chunk)
        sent += len(chunk)
        if time.monotonic() - last >= 60:
            print('Progress worker=' + str(worker) + ' name=' + name + ' sent=' + str(sent), flush=True)
            last = time.monotonic()
    response = conn.getresponse()
    body = response.read().decode()
    finished = time.time()
    conn.close()
    if response.status != 201:
        raise RuntimeError('Upload rejected: HTTP ' + str(response.status) + ' ' + body[:1500])
    uploaded = json.loads(body)
    record = {'event': 'uploaded', 'worker': worker, 'name': name, 'id': uploaded['id'], 'url': 'https://pixeldrain.dev/u/' + uploaded['id'], 'bytes': SIZE, 'sha256': digest.hexdigest(), 'started_at': started, 'finished_at': finished, 'seconds': round(finished - started, 3), 'MB_per_second': round(SIZE / (finished - started) / 1e6, 3)}
    emit(record)
    stored = info(uploaded['id'])
    if stored['size'] != SIZE or stored['hash_sha256'] != record['sha256'] or not stored.get('can_edit'):
        raise RuntimeError('Stored size, hash, or account ownership verification failed for ' + uploaded['id'])
    emit({'event': 'verified', **{k: v for k, v in record.items() if k != 'event'}})

try:
    req = urllib.request.Request('https://pixeldrain.dev/api/user', headers={'Authorization': 'Bearer ' + key})
    with urllib.request.urlopen(req, timeout=60) as res:
        account = json.load(res)
    if not account.get('can_upload') or account['subscription']['file_size_limit'] < SIZE:
        raise RuntimeError('Account cannot upload an 8 GB file')
    while True:
        upload()
        if args.once:
            break
except Exception as exc:
    emit({'event': 'error', 'worker': worker, 'message': str(exc).replace(key, '[REDACTED]')})
    raise SystemExit(1)
