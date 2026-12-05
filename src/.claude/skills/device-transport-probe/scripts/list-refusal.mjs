// Directory-listing refusal probe: asks for a folder that does not exist, reads the device's refusal
// (Fail token + one error line), then lists "/" at once with no buffer clear. A clean listing right
// after proves the link stayed in step, which the engine's skip-and-continue indexing relies on.
// The engine must be stopped: a raw probe and the API cannot share the port.
//   node list-refusal.mjs <COM4 | 192.168.1.37[:2112]> [--missing /index-resilience-missing/]
import { open, tokenBytes, Token, Drive, since } from './lib/wire.mjs';

const argv = process.argv.slice(2);
const target = argv[0];
if (!target || target.startsWith('--')) {
  console.error('usage: node list-refusal.mjs <COM4 | 192.168.1.37[:2112]> [--missing /index-resilience-missing/]');
  process.exit(2);
}
const missingIndex = argv.indexOf('--missing');
const missingPath = missingIndex < 0 ? '/index-resilience-missing/' : argv[missingIndex + 1];

const AckBytes = [0xcc, 0x64];
const FailBytes = [0x7f, 0x9b];
const StartBytes = [0x5a, 0x5a];
const EndBytes = [0xa5, 0xa5];
const ReplyTimeoutMs = 20000;
const IdleCheckMs = 500;

const link = await open(target);
let queue = Buffer.alloc(0);
let waiter = null;
link.onData((chunk) => {
  queue = Buffer.concat([queue, chunk]);
  waiter?.();
});
link.onClose((why) => console.log(`link closed: ${why}`));

/** Resolves once `ready()` holds on the queue, or rejects after `timeoutMs`. */
function until(ready, timeoutMs, what) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiter = null; reject(new Error(`timed out after ${timeoutMs} ms waiting for ${what}; queued: ${hex(queue)}`)); }, timeoutMs);
    const check = () => {
      if (!ready()) return;
      clearTimeout(timer);
      waiter = null;
      resolve();
    };
    waiter = check;
    check();
  });
}

const hex = (buf) => [...buf].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ') || '(none)';
const take = (n) => { const out = queue.subarray(0, n); queue = queue.subarray(n); return out; };
const endsWith = (buf, tail) => buf.length >= tail.length && tail.every((b, i) => buf[buf.length - tail.length + i] === b);

async function readTwo(expected, name, timeoutMs) {
  await until(() => queue.length >= 2, timeoutMs, name);
  const got = take(2);
  if (got[0] !== expected[0] || got[1] !== expected[1]) throw new Error(`expected ${name} (${hex(Buffer.from(expected))}) but got ${hex(got)}`);
}

/** The request the engine sends: token, Ack, storage (1), skip (2), take (2), path + NUL. */
async function sendList(dirPath) {
  await link.write(tokenBytes(Token.ListDirectory));
  await readTwo(AckBytes, 'Ack after the list token', ReplyTimeoutMs);
  await link.write(Buffer.concat([
    Buffer.from([Drive.SD]),
    Buffer.from([0, 0]),
    Buffer.from([9999 >> 8, 9999 & 0xff]),
    Buffer.from(dirPath, 'latin1'),
    Buffer.from([0]),
  ]));
}

let failed = false;
try {
  const t0 = performance.now();
  console.log(`link ${link.name} (${link.kind})`);

  console.log(`\n1. list ${missingPath} (expect a refusal)`);
  await sendList(missingPath);
  console.log(`+${since(t0)} ms  list token acknowledged, path sent`);
  await readTwo(FailBytes, 'Fail token', ReplyTimeoutMs);
  console.log(`+${since(t0)} ms  Fail token (7F 9B)`);
  await until(() => queue.includes(0x0a), 2000, 'the end of the refusal line');
  const lineEnd = queue.indexOf(0x0a) + 1;
  const refusal = take(lineEnd).toString('latin1').trimEnd();
  console.log(`+${since(t0)} ms  refusal line: ${JSON.stringify(refusal)}`);

  // No buffer clear and no pause: this is the in-step proof.
  console.log('\n2. list / immediately (expect Ack, Ack, start token, NDJSON, end token)');
  const t1 = performance.now();
  await sendList('/');
  console.log(`+${since(t1)} ms  list token acknowledged, path sent`);
  await readTwo(AckBytes, 'Ack after the path', ReplyTimeoutMs);
  console.log(`+${since(t1)} ms  path Ack`);
  await readTwo(StartBytes, 'start token (5A 5A)', 2000);
  console.log(`+${since(t1)} ms  start token (5A 5A)`);
  await until(() => endsWith(queue, EndBytes), 300000, 'end token (A5 A5)');
  const body = take(queue.length - EndBytes.length).toString('latin1');
  take(EndBytes.length);
  const lines = body.split(/\r?\n/).filter((l) => l.trim());
  const malformed = lines.filter((l) => { try { JSON.parse(l); return false; } catch { return true; } });
  console.log(`+${since(t1)} ms  end token (A5 A5): ${lines.length} NDJSON lines, ${malformed.length} not JSON`);
  lines.slice(0, 5).forEach((l) => console.log(`   ${l}`));
  if (lines.length > 5) console.log(`   ... ${lines.length - 5} more`);
  if (malformed.length) failed = true;

  await new Promise((resolve) => setTimeout(resolve, IdleCheckMs));
  console.log(`\nleft over after ${IdleCheckMs} ms idle: ${queue.length} bytes (${hex(queue)})`);
  if (queue.length > 0) failed = true;
  take(queue.length);

  if (!lines.length) failed = true;
  console.log(failed ? '\nRESULT: FAIL - the link did not stay in step' : '\nRESULT: PASS - the listing after the refusal was clean and the link is idle');
} catch (err) {
  failed = true;
  console.log(`\nRESULT: FAIL - ${err.message}`);
} finally {
  await link.close();
}
process.exit(failed ? 1 : 0);
