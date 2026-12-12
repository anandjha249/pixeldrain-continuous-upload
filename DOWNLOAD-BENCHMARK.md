# Download 120 test files

The manually triggered workflow downloads 120 generated 8 GB test files selected from the existing account JSON snapshot. The manifest contains only these generated test files, not the complete account listing.

Four GitHub-hosted runners operate concurrently. Each job handles exactly one file using four aria2 HTTP connections. GitHub disposes of its hosted runner after the job. Hosted runner IPs may be reused by the platform; the workflow records the observed outbound IP rather than promising a unique IP for every file.

For every file, headless Playwright opens its page and clicks Download. The native browser download event provides the real URL. That browser transfer is cancelled immediately, and aria2 then downloads the file. The short browser request may consume a small amount of the transfer allowance. No proxies, new-IP retries or automatic job reruns are used. API failures stop the affected job. Server throttling is respected. A download stops after 50 minutes; the job has a 65-minute timeout including setup.

8 GB files exceed the free per-IP 6 GB allowance, so throttling can materially extend completion time. No uploaded Pixeldrain files are deleted or modified.

Public results include each runner's outbound IP, generated filename, file ID, captured download URL, seconds, MB/s, Gbps, SHA-256 and error status. Per-file artifacts are available as jobs complete. The final download-120-report artifact contains results.json and files.csv, retained for seven days. Successful payloads are not uploaded to GitHub; they disappear with the runner.

The API key is read only from the existing PIXELDRAIN_API_KEY repository secret. No push or schedule triggers are configured.
