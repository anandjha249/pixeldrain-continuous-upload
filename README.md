# Continuous Pixeldrain upload test

Manually launched workflow with 20 parallel standard GitHub-hosted Ubuntu workers. Each uploads generated zero-filled payloads of exactly 8,000,000,000 bytes, under a freshly generated 16-character hexadecimal filename for every upload.

Each job has a 360-minute timeout. Workers continue until GitHub stops them, a user cancels the run, or an API/network/verification error stops that worker. No automatic restarts or scheduled runs are configured. This workload can transfer and retain many terabytes. API limits are respected; rejected uploads stop the affected worker.

## Credentials

Provide PIXELDRAIN_API_KEY as a GitHub Actions repository secret. Never commit the API key. The workflow has read-only repository permissions and does not expose the key in logs.

## Results and retention

Completed files remain on the Pixeldrain account. No DELETE requests are issued. Pixeldrain's normal account retention policy still applies. Files interrupted by the timeout may not finish uploading.

Every successful upload is logged with filename, file ID, URL, size, SHA-256 and throughput. Remote size, hash, and ownership are then verified. Worker JSONL manifests are uploaded as artifacts on a best-effort basis; a hard job timeout may prevent that final step. Public logs expose generated file links, but contain no private payload data.

Payloads are streamed from a small reusable memory buffer on the runner. No 8 GB file is created on the user's machine. There is no content compression. Identical content may be deduplicated internally by Pixeldrain.

Run via Actions > Continuous 8 GB uploads - 20 workers > Run workflow. Stop via Cancel workflow. A timeout or cancellation is an expected end state for this deliberately continuous workflow.
