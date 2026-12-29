import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import manifest from '../package.json' with { type: 'json' };
import { Courier } from './courier.ts';
import { KeyRefused, Server, TryLater, serverAddress, type Company } from './server.ts';
import { Store } from './store.ts';

const HELP = `Obelus folder watcher ${manifest.version}

Sends every new invoice in a folder to Obelus: XML, PDF, ZIP and P7M files, also from folders inside it.
Your files are only read. They are never changed, moved or deleted.

  node obelus-courier.mjs --server https://obelus.example.com --folder "C:\\Invoices"

  --server <address>   Where your Obelus runs
  --folder <path>      The folder to watch. Can be given more than once.
  --once               Send what is there now, then stop
  --forget-key         Forget the access key for this server, then stop
  --help               Show this text

The access key is asked for once and remembered. Create one in Obelus under Settings, Automatic import.
To run without anyone at the keyboard, put the key in the environment variable OBELUS_KEY.`;

class Stop extends Error {}

const say = (line: string): void => console.log(`${new Date().toTimeString().slice(0, 5)}  ${line}`);

async function main(): Promise<void> {
  const { values } = readArguments();
  if (values.help || (!values.server && !values.folder)) {
    console.log(HELP);
    return;
  }
  if (!values.server) throw new Stop('Say where your Obelus runs, for example --server https://obelus.example.com');
  const address = serverAddress(values.server);
  const store = new Store();
  if (values['forget-key']) {
    console.log(store.forgetKey(address) ? `The key for ${address} is forgotten.` : `There is no key for ${address}.`);
    return;
  }
  const folders = (values.folder ?? []).map((folder) => resolve(folder));
  if (folders.length === 0) throw new Stop('Say which folder to watch, for example --folder "C:\\Invoices"');
  for (const folder of folders) if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Stop(`There is no folder ${folder}`);

  const { server, company } = await connect(address, store);
  console.log(`Connected to ${company.name}. ${folders.map((f) => `Watching ${f}`).join('\n')}`);
  const courier = new Courier({ server, companyId: company.id, folders, store, say });

  if (values.once) {
    // The first look only takes notes. The second one sends the files that did not change in between.
    for (let rest = await courier.look(); !rest.wakeable; rest = await courier.look()) {
      if (rest.ms > 5 * 60_000) return;
      await pause(rest.ms);
    }
    console.log('Done.');
    return;
  }
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop.abort());
  console.log('Press Ctrl+C to stop.\n');
  await courier.run(stop.signal);
}

function readArguments() {
  try {
    return parseArgs({
      options: {
        server: { type: 'string' },
        folder: { type: 'string', multiple: true },
        once: { type: 'boolean' },
        'forget-key': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new Stop(`${(error as Error).message}\nRun with --help to see how it works.`);
  }
}

/** Finds a key that works: from the environment, from last time, or typed in now. */
async function connect(address: string, store: Store): Promise<{ server: Server; company: Company }> {
  const given = process.env['OBELUS_KEY'];
  let key = given ?? store.key(address);
  for (;;) {
    key ??= await askForKey(address);
    const server = new Server(address, key);
    try {
      const company = await server.company();
      if (!given) store.saveKey(address, key);
      return { server, company };
    } catch (error) {
      if (!(error instanceof KeyRefused) || given || !process.stdin.isTTY) throw error;
      console.log(error.message);
      store.forgetKey(address);
      key = null;
    }
  }
}

/** Reads the key without showing it. */
async function askForKey(address: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Stop('There is no access key yet. Start the program in a terminal once, or set OBELUS_KEY.');
  stdout.write(`Access key for ${address}: `);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  let typed = '';
  try {
    for await (const chunk of stdin.iterator({ destroyOnReturn: false }) as AsyncIterable<string>) {
      for (const character of chunk) {
        if (character === '\u0003') throw new Stop('Stopped.');
        if (character === '\r' || character === '\n') {
          stdout.write('\n');
          if (typed.trim()) return typed.trim();
          stdout.write('Access key: ');
        } else if (character === '\u007F' || character === '\b') typed = typed.slice(0, -1);
        else if (character >= ' ') typed += character;
      }
    }
    throw new Stop('No key was entered.');
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
  }
}

main().catch((error: unknown) => {
  // People see this in a terminal. Only a mistake in the program itself deserves a stack trace.
  const expected = error instanceof Stop || error instanceof KeyRefused || error instanceof TryLater || (error instanceof Error && error.constructor === Error);
  console.error(expected ? (error as Error).message : error);
  process.exitCode = 1;
});
