import type { Message } from './mailer.ts';
import { language, say } from '@obelus/i18n';

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

interface Content {
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  rows?: [string, string][];
  footer: string;
}

/** Plain, quiet mail that works in every client. Colours match the app but stay readable in light mode. */
function render(to: string, subject: string, content: Content): Message {
  const text = [
    content.heading,
    '',
    ...content.paragraphs,
    ...(content.rows ? ['', ...content.rows.map(([a, b]) => `${a}: ${b}`)] : []),
    ...(content.button ? ['', `${content.button.label}: ${content.button.url}`] : []),
    '',
    content.footer,
  ].join('\n');
  const paragraph = 'margin:0 0 16px;font-size:16px;line-height:1.55;color:#1c2421';
  const html = `<!doctype html><html lang="${language()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:32px 16px;background:#eef0ec;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:8px" cellpadding="0" cellspacing="0"><tr><td style="padding:32px">
<p style="margin:0 0 24px;font-size:18px;font-weight:700;color:#1c2421">&divide; Obelus</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#1c2421">${escape(content.heading)}</h1>
${content.paragraphs.map((p) => `<p style="${paragraph}">${escape(p)}</p>`).join('\n')}
${content.rows ? `<table role="presentation" width="100%" style="margin:0 0 20px;border-top:1px solid #dfe3dd" cellpadding="0" cellspacing="0">${content.rows.map(([a, b]) => `<tr><td style="padding:10px 0;border-bottom:1px solid #dfe3dd;font-size:15px;color:#1c2421">${escape(a)}</td><td align="right" style="padding:10px 0 10px 16px;border-bottom:1px solid #dfe3dd;font-size:15px;color:#1c2421;white-space:nowrap">${escape(b)}</td></tr>`).join('')}</table>` : ''}
${content.button ? `<p style="margin:8px 0 24px"><a href="${escape(content.button.url)}" style="display:inline-block;background:#f4d03f;color:#14191a;text-decoration:none;font-weight:600;font-size:16px;padding:12px 20px;border-radius:6px">${escape(content.button.label)}</a></p>` : ''}
<p style="margin:0;font-size:13px;line-height:1.5;color:#5d6863">${escape(content.footer)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { to, subject, text, html };
}

export const verifyEmail = (to: string, name: string, url: string) =>
  render(to, say`Confirm your email address`, {
    heading: say`Welcome, ${name}`,
    paragraphs: [say`Please confirm that this is your email address. You need it to invite colleagues and to reset your password.`],
    button: { label: say`Confirm email address`, url },
    footer: say`The link works for 7 days. If you did not create an Obelus account, you can ignore this message.`,
  });

export const resetPassword = (to: string, name: string, url: string) =>
  render(to, say`Choose a new password`, {
    heading: say`Hello ${name}`,
    paragraphs: [say`Someone asked for a new password for your account. Use the button to choose one.`],
    button: { label: say`Choose a new password`, url },
    footer: say`The link works for one hour and only once. If this was not you, ignore this message and your password stays the same.`,
  });

export const passwordChanged = (to: string, name: string) =>
  render(to, say`Your password was changed`, {
    heading: say`Hello ${name}`,
    paragraphs: [say`The password of your Obelus account was just changed, and all other devices were signed out.`],
    footer: say`If this was not you, use “Forgot your password?” on the sign-in page right away.`,
  });

export const confirmNewEmail = (to: string, name: string, url: string) =>
  render(to, say`Confirm your new email address`, {
    heading: say`Hello ${name}`,
    paragraphs: [say`You want to use this address for your Obelus account. It changes as soon as you confirm.`],
    button: { label: say`Use this address`, url },
    footer: say`The link works for one day. If you did not ask for this, ignore this message and nothing changes.`,
  });

export const emailChanged = (to: string, name: string, now: string) =>
  render(to, say`Your email address was changed`, {
    heading: say`Hello ${name}`,
    paragraphs: [say`Your Obelus account now uses ${now}. This address no longer works for signing in.`],
    footer: say`If this was not you, someone knows your password. Answer this message or write to the operator of this service right away.`,
  });

export const accountDeleted = (to: string, name: string) =>
  render(to, say`Your account was deleted`, {
    heading: say`Goodbye, ${name}`,
    paragraphs: [say`Your Obelus account and your sign-in details are deleted. You will not hear from us again.`],
    footer: say`You get this message because the account was deleted with your password.`,
  });

export const inviteToCompany = (to: string, inviter: string, company: string, url: string) =>
  render(to, say`${inviter} invited you to ${company}`, {
    heading: say`Join ${company} on Obelus`,
    paragraphs: [say`${inviter} invited you to check supplier invoices together. Obelus compares every invoice line with what was agreed.`],
    button: { label: say`Accept the invitation`, url },
    footer: say`The invitation works for 14 days. If you do not know the sender, you can ignore this message.`,
  });

export const bankAccountChanged = (to: string, company: string, supplier: string, invoice: string, account: string, url: string) =>
  render(to, say`Check before paying: new bank account for ${supplier}`, {
    heading: say`${supplier} wants to be paid on a new account`,
    paragraphs: [
      say`An invoice for ${company} names a bank account that you have not paid before. Criminals often send copies of real invoices with their own account.`,
      say`Call the supplier on a number you already have, not the one on the invoice. Pay only after they confirm.`,
    ],
    rows: [[say`Invoice`, invoice], [say`New account`, account]],
    button: { label: say`Look at the invoice`, url },
    footer: say`You get this message because you check invoices for this company.`,
  });

export const weeklyDigest = (to: string, company: string, summary: { heading: string; rows: [string, string][] }, url: string) =>
  render(to, `${company}: ${summary.heading}`, {
    heading: summary.heading,
    paragraphs: [say`These are the marks that are waiting for a decision, largest first.`],
    rows: summary.rows,
    button: { label: say`Review the marks`, url },
    footer: say`You get this summary once a week when something new was found. You can switch it off under Settings in ${company}.`,
  });
