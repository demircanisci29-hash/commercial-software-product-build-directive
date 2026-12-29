import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import type { Config } from '../config.ts';

export interface Message {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: Message): Promise<void>;
}

export function createMailer(config: Config, log: { info: (data: object, message: string) => void }): Mailer {
  if (config.smtpUrl) {
    const transport = nodemailer.createTransport(config.smtpUrl);
    return {
      async send(message) {
        await transport.sendMail({ from: config.mailFrom, ...message });
      },
    };
  }
  // Without a mail server, messages are written to a folder so that links in them can still be followed.
  const folder = join(config.dataDir, 'outbox');
  mkdirSync(folder, { recursive: true });
  return {
    async send(message) {
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_${message.to.replace(/[^\w@.-]/g, '')}.html`;
      writeFileSync(join(folder, name), `<!-- To: ${message.to}\nSubject: ${message.subject}\n\n${message.text.replace(/--/g, '- -')}\n-->\n${message.html}`);
      log.info({ file: join(folder, name), subject: message.subject }, 'No mail server configured. The message was saved to a file.');
    },
  };
}
