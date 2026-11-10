// Scheduled backup client. Reads credentials from hidden stdin; never writes them to disk.
import { createHash, createHmac } from 'node:crypto';
const input = await new Promise((resolve, reject) => {
  let value = '';
  const terminal = process.stdin.isTTY;
  const finish = () => { process.stdin.removeAllListeners('data'); if (terminal) process.stdin.setRawMode(false); process.stdin.pause(); resolve(value); };
  if (terminal) process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { value += chunk; if (value.includes('\u0003')) reject(Error('Cancelled')); else if (value.length > 16000) reject(Error('Input too large')); else if (value.includes('\n') || value.includes('\r')) finish(); });
  process.stdin.once('end', finish); process.stdin.resume();
  if (terminal) process.stderr.write('Ready for backup service JSON on stdin (input is hidden).\n');
});
try {
  const { serviceToken, url, mode = 'daily' } = JSON.parse(input);
  if (typeof serviceToken !== 'string' || !serviceToken) throw Error('Site service access is unavailable');
  const key = createHash('sha256').update(serviceToken).digest();
  if (mode === 'key') process.stdout.write(JSON.stringify({ key: key.toString('hex') }) + '\n');
  else {
    if (!['daily', 'verify'].includes(mode)) throw Error('Invalid backup operation');
    const origin = new URL(url).origin;
    if (new URL(origin).protocol !== 'https:') throw Error('HTTPS is required');
    const body = JSON.stringify({ action: mode });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', key).update(timestamp + '\n' + body).digest('hex');
    const response = await fetch(origin + '/api/backup-job', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'OAI-Sites-Authorization': 'Bearer ' + serviceToken, 'X-Backup-Timestamp': timestamp, 'X-Backup-Signature': signature }, body });
    const result = await response.json();
    if (!response.ok || !result.ok || !result.verified) throw Error(result.error || 'Backup verification failed');
    process.stdout.write(JSON.stringify(result) + '\n');
  }
} catch (error) { process.stderr.write(error.message + '\n'); process.exitCode = 1; }
