import { invalid } from '../lib/errors.ts';
import { say } from '@obelus/i18n';

/** The passwords attackers try first. Longer lists add little once ten characters are required. */
const COMMON = new Set(
  `1234567890 12345678910 0123456789 1111111111 0000000000 1q2w3e4r5t 1qaz2wsx3edc qwertyuiop qwertzuiop azertyuiop qwerty12345 qwerty123456
   password12 password123 password1234 password12345 passwort123 passwort1234 motdepasse wachtwoord wachtwoord1 contrasena parola1234 sifre12345
   letmein123 iloveyou123 welcome123 welcome1234 willkommen willkommen1 changeme123 admin12345 administrator football123 sunshine123
   princess123 monkey12345 dragon12345 abcdefghij abcd123456 abc1234567 asdfghjkl1 zxcvbnm123 trustno1234 superman123 liverpool1`.split(/\s+/),
);

export function checkNewPassword(password: string, email: string): void {
  const fail = (message: string) => {
    throw invalid(say`Choose a different password.`, { password: message });
  };
  if (password.length < 10) fail(say`Use at least 10 characters. A few random words work well.`);
  if (password.length > 200) fail(say`Use at most 200 characters.`);
  const plain = password.toLowerCase();
  if (COMMON.has(plain) || /^(.)\1+$/.test(plain)) fail(say`This password is on every list of common passwords.`);
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (plain === email.toLowerCase() || (local.length >= 5 && plain.replace(/\d+$/, '') === local)) fail(say`Do not use your email address as the password.`);
}
