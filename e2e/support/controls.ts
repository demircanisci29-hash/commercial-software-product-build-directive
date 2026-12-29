/**
 * Runs inside every page of the tests. Notes each button, link and field that appears, and each one that is used, so
 * that the report after the run can name every control that no test has touched.
 */
export function recordControls(): void {
  const report = (window as unknown as { __control?: (kind: 'seen' | 'used', name: string) => Promise<void> }).__control;
  if (!report) return;
  // Controls that repeat with other words in them count as one.
  const groups: [string, string][] = [
    ['.mark-row', 'a mark in the list'],
    ['.mark-list .check input', 'checkbox of a mark'],
    ['.attention .btn', 'button of something urgent'],
    ['.attention a', 'link of something urgent'],
    ['a.row-link', 'link of a table row'],
    ['tr.go button.link', 'a product in the table'],
    ['.drift a', 'price trend of a supplier'],
    ['.company-switch', 'company switch'],
    ['.menu[aria-label="Companies"] a[href*="/w/"]', 'a company in the switch'],
    ['.note-card .head', 'a mark beside the invoice'],
    ['.paper .spot', 'a correction on the paper'],
    ['.timeline a', 'link in a list'],
    ['.context a', 'link below a mark'],
    ['.facts a', 'link in a list of facts'],
    ['.page-head p a', 'link in the subtitle'],
    ['.notice a:not(.btn)', 'link in a message'],
    ['.side-foot nav a:last-child', 'account link'],
    ['.dates a', 'source of a date'],
    ['.preview select', 'column of a table'],
    ['.demo select', 'choice of own invoices'],
  ];
  // What surrounds every page counts once.
  const frames: [string, string][] = [
    ['.toast', 'short message'],
    ['dialog > header', 'every dialog'],
    ['.settings > nav', 'settings navigation'],
    ['nav.tabs', 'tabs of a supplier'],
    ['.crumb', 'link back'],
    ['.entry .logo-link', 'sign-in pages'],
    ['.mark-sheet', 'mark on a phone'],
    ['.site-head, .site > .skip', 'website header'],
    ['.site-foot', 'website footer'],
    ['.side, .shell > .skip', 'side bar'],
    ['.top', 'top bar on phones'],
    ['.tabbar', 'tab bar on phones'],
    ['.banners', 'message above the page'],
  ];
  const place = (el: Element) =>
    frames.find(([selector]) => el.closest(selector))?.[1] ??
    location.pathname
      .replace(/^\/app\/w\/[^/]+/, '/app/company')
      .replace(/\/(inv|clm|sup)_\w+/, '/one')
      .replace(/(\/suppliers\/one)\/\w+/, el.closest('.page-head, .lead') ? '$1' : '$&');
  const name = (el: Element): string | null => {
    // The payment page of the stand-in is not ours.
    if (/^\/(pay|portal)\//.test(location.pathname)) return null;
    if (el.closest('[hidden], [inert]') || el.getAttribute('type') === 'hidden') return null;
    const group = groups.find(([selector]) => el.matches(selector));
    if (group) return `${place(el)} | ${group[1]}`;
    const field = el as HTMLInputElement;
    const text = el.getAttribute('aria-label') ?? field.labels?.[0]?.innerText.split('\n')[0] ?? (el as HTMLElement).innerText ?? '';
    const short = text
      .replace(/\s+/g, ' ')
      .replace(/\(optional\)/, '')
      .replace(/“[^”]*”/g, '“…”')
      .replace(/^(Delete the price of|Role of|Remove|Delete|Hold|Accept|Earlier invoice from|Later invoice from) .+/, '$1 …')
      .replace(/[\d][\d.,]*/g, '#')
      .replace(/^(\D+?) ?#$/, '$1')
      .replace(/^# (invoice|row|file|mark)s\b/, '# $1')
      .replace(/^Copied$/, 'Copy')
      .replace(/^Hide password$/, 'Show password')
      .trim()
      .slice(0, 60);
    const inDialog = el.closest('dialog > .body')?.parentElement;
    // The dialog of a product carries the name of the product.
    const dialog = inDialog?.querySelector('.chart') ? 'A product' : inDialog?.querySelector('h2')?.textContent?.replace(/\d+/g, '#').replace(/ of .+| “.+|(Delete|Discard) .+\?/, ' …');
    return `${place(el)} | ${dialog ? `${dialog.trim()}: ` : ''}${short || el.tagName.toLowerCase()}`;
  };
  const noted = new Set<string>();
  const note = (kind: 'seen' | 'used', el: Element) => {
    const label = name(el);
    if (!label || noted.has(kind + label)) return;
    noted.add(kind + label);
    void report(kind, label);
  };
  const CONTROLS = 'button, a[href], input, select, textarea, summary';
  let planned = false;
  const look = () => {
    planned = false;
    for (const el of document.querySelectorAll(CONTROLS)) {
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && !(el as HTMLButtonElement).disabled) note('seen', el);
    }
  };
  const plan = () => {
    if (planned) return;
    planned = true;
    setTimeout(look, 60);
  };
  new MutationObserver(plan).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'disabled', 'class'] });
  const used = (event: Event) => {
    const el = (event.target as Element | null)?.closest?.(CONTROLS);
    if (el) note('used', el);
  };
  for (const type of ['click', 'change', 'input']) addEventListener(type, used, true);
}
