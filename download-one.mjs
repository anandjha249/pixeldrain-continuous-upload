import { chromium } from 'playwright';
import { mkdir, readFile, writeFile, appendFile, stat, unlink, chmod } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const index = Number(process.env.FILE_INDEX);
const manifest = JSON.parse(await readFile('download-manifest-120.json', 'utf8'));
const file = manifest.files[index];
if (!file) throw new Error('File index outside manifest');
const key = process.env.PIXELDRAIN_API_KEY.trim();
const origin = 'https://pixeldrain.dev';
const evidence = 'download-evidence';
await mkdir(evidence, { recursive: true });
const resultPath = evidence + '/result.json';
const result = {
  index, fileId: file.id, filename: file.name, expectedBytes: file.size,
  expectedSha256: file.hash_sha256, pageUrl: origin + '/u/' + file.id,
  ariaConnections: 4, success: false, jobStartedAt: new Date().toISOString(),
  runId: process.env.GITHUB_RUN_ID, runnerName: process.env.RUNNER_NAME
};
const scrub = value => String(value).split(key).join('[REDACTED]');
const save = () => writeFile(resultPath, JSON.stringify(result, null, 2));
let browser;
let conf;
let child;
let stopping = false;
async function stop(signal) {
  if (stopping) return;
  stopping = true;
  result.error = 'Interrupted by ' + signal;
  result.finishedAt = new Date().toISOString();
  if (child) child.kill('SIGTERM');
  try { result.partialBytes = (await stat('payload.bin')).size; } catch {}
  await save();
  process.exit(1);
}
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
try {
  const ipResponse = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(30000) });
  if (!ipResponse.ok) throw new Error('Outbound IP lookup failed: HTTP ' + ipResponse.status);
  result.publicIp = (await ipResponse.json()).ip;
  console.log(JSON.stringify({ event: 'runner', index, fileId: file.id, ip: result.publicIp, expectedBytes: file.size }));
  await save();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  let resolveLink;
  let rejectLink;
  let timer;
  const linkPromise = new Promise((resolve, reject) => { resolveLink = resolve; rejectLink = reject; });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname === '/api/file/' + file.id && request.method() === 'GET') {
      result.capturedDownloadUrl = url.href;
      result.browserPayloadTransferBlocked = true;
      clearTimeout(timer);
      resolveLink(url.href);
      await route.abort('aborted');
      return;
    }
    const headers = { ...request.headers() };
    if (url.origin === origin) headers.authorization = 'Bearer ' + key;
    await route.continue({ headers });
  });
  const page = await context.newPage();
  await page.goto(result.pageUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const button = page.getByRole('button', { name: 'Download', exact: true }).first();
  await button.waitFor({ state: 'visible', timeout: 30000 });
  timer = setTimeout(() => rejectLink(new Error('Download URL was not captured after clicking')), 45000);
  const click = button.click({ timeout: 30000 }).catch(error => {
    if (!result.capturedDownloadUrl) throw error;
  });
  await Promise.all([linkPromise, click]);
  clearTimeout(timer);
  if (new URL(result.capturedDownloadUrl).origin !== origin) throw new Error('Unexpected download origin');
  result.linkCapturedAt = new Date().toISOString();
  await browser.close(); browser = null;
  await save();
  console.log(JSON.stringify({ event: 'captured-link', index, url: result.capturedDownloadUrl }));
  conf = process.env.RUNNER_TEMP + '/aria-secret-' + index + '.conf';
  await writeFile(conf, 'header=Authorization: Bearer ' + key + '\nheader=Accept-Encoding: identity\n');
  await chmod(conf, 0o600);
  const args = [
    '--conf-path=' + conf, '--no-netrc=true', '--max-connection-per-server=4',
    '--split=4', '--min-split-size=16M', '--file-allocation=none',
    '--max-tries=1', '--connect-timeout=60', '--timeout=120',
    '--auto-file-renaming=false', '--show-console-readout=false',
    '--summary-interval=30', '--console-log-level=notice',
    '--out=payload.bin', result.capturedDownloadUrl
  ];
  result.downloadStartedAt = new Date().toISOString();
  result.downloadStartedEpoch = Date.now()/1000;
  await save();
  const started = performance.now();
  child = spawn('aria2c', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  const onOutput = bytes => {
    const text = scrub(bytes.toString());
    log += text;
    process.stdout.write(text);
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);
  let timedOut = false;
  const watchdog = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, 50*60*1000);
  let code;
  try {
    code = await new Promise((resolve, reject) => { child.on('close', resolve); child.on('error', reject); });
  } finally { clearTimeout(watchdog); }
  const duration = (performance.now()-started)/1000;
  child = null;
  result.exitCode = code;
  result.downloadSeconds = duration;
  result.downloadFinishedAt = new Date().toISOString();
  result.downloadFinishedEpoch = Date.now()/1000;
  await writeFile(evidence + '/aria2.log', log);
  const bytes = (await stat('payload.bin').catch(() => ({size:0}))).size;
  result.bytesOnDisk = bytes;
  if (timedOut) throw new Error('Download stopped after the 50-minute per-file limit');
  if (code !== 0) throw new Error('aria2 failed with exit code ' + code);
  if (bytes !== file.size) throw new Error('Downloaded size differs from manifest');
  result.MB_per_second = bytes/duration/1e6;
  result.Gbps = bytes*8/duration/1e9;
  await save();
  const digest = createHash('sha256');
  for await (const chunk of createReadStream('payload.bin')) digest.update(chunk);
  result.sha256 = digest.digest('hex');
  if (result.sha256 !== file.hash_sha256) throw new Error('SHA-256 differs from manifest');
  result.verified = true;
  result.success = true;
} catch (error) {
  result.error = scrub(error);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (conf) await unlink(conf).catch(() => {});
  result.finishedAt = new Date().toISOString();
  await save();
  console.log(JSON.stringify(result, null, 2));
}
if (!result.success) process.exitCode = 1;
