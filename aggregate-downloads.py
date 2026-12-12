import csv, json, os
from pathlib import Path
rows = [json.loads(p.read_text()) for p in Path('results').rglob('result.json')]
rows.sort(key=lambda r:r['index'])
ok = [r for r in rows if r.get('success')]
report = {'requested_files': 120, 'reported_files': len(rows), 'successful_files': len(ok), 'failed_files': len(rows)-len(ok), 'total_verified_bytes': sum(r['expectedBytes'] for r in ok), 'unique_runner_ips': len({r['publicIp'] for r in rows if r.get('publicIp')}), 'files': rows}
if ok:
    wall = max(r['downloadFinishedEpoch'] for r in ok)-min(r['downloadStartedEpoch'] for r in ok)
    report['elapsed_download_window_seconds'] = wall
    report['aggregate_MB_per_second'] = report['total_verified_bytes']/wall/1e6
    report['mean_per_file_MB_per_second'] = sum(r['MB_per_second'] for r in ok)/len(ok)
Path('report').mkdir(exist_ok=True)
Path('report/results.json').write_text(json.dumps(report, indent=2))
columns = ['index','fileId','filename','publicIp','expectedBytes','downloadSeconds','MB_per_second','Gbps','success','verified','capturedDownloadUrl','error']
with Path('report/files.csv').open('w',newline='') as f:
    writer = csv.DictWriter(f, fieldnames=columns, extrasaction='ignore')
    writer.writeheader()
    writer.writerows(rows)
with open(os.environ['GITHUB_STEP_SUMMARY'],'a') as f:
    f.write('# 120-file download results\n\n')
    f.write(json.dumps({k:v for k,v in report.items() if k!='files'},indent=2)+'\n\n')
    f.write('| File | Runner IP | MB/s | Seconds | Status |\n|---|---|---:|---:|---|\n')
    for r in rows:
        f.write('| '+r['filename']+' | '+str(r.get('publicIp',''))+' | '+str(round(r.get('MB_per_second',0),2))+' | '+str(round(r.get('downloadSeconds',0),2))+' | '+('Verified' if r.get('success') else r.get('error','Failed')).replace('|','/')+' |\n')
print(json.dumps({k:v for k,v in report.items() if k!='files'},indent=2))
if len(ok)!=120:
    raise SystemExit(1)
