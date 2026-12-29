/** Starts the server and the web app together. Stop both with Ctrl+C. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const node = process.execPath;
const children = [];
let stopping = false;

function run(name, colour, args, cwd) {
  const child = spawn(node, args, { cwd, stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '1' } });
  const prefix = `\u001B[${colour}m${name}\u001B[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) process.stdout.write(`${prefix}${pretty(line)}\n`);
    });
  }
  child.on('exit', (code) => {
    if (!stopping) {
      console.log(`${prefix}stopped with code ${code}.`);
      stop(code ?? 1);
    }
  });
  children.push(child);
}

/** The server logs JSON for machines. During development, one short line is easier to read. */
function pretty(line) {
  if (!line.startsWith('{')) return line;
  try {
    const { level, msg, req, res, err, responseTime, file } = JSON.parse(line);
    if (req) return '';
    if (res) return `${res.statusCode} in ${Math.round(responseTime)} ms`;
    return `${level >= 50 ? '\u001B[31m' : level >= 40 ? '\u001B[33m' : ''}${msg}\u001B[0m${file ? `\n       ${file}` : ''}${err ? `\n${err.stack}` : ''}`;
  } catch {
    return line;
  }
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());

const web = process.env.WEB_PORT ?? '4610';
process.env.PUBLIC_URL ??= `http://localhost:${web}`;
run('server', 33, ['--watch', '--watch-preserve-output', 'src/main.ts'], `${root}/apps/server`);
run('web   ', 36, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))], `${root}/apps/web`);
console.log(`\nObelus starts at http://localhost:${web} (the app is at /app)\n`);
