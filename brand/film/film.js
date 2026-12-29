import { VO, COUNT, HITS, LENGTH } from './cues.js';

/* ---- Tools: every picture is a function of the time, so each frame can be drawn on its own. ---- */
const C = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const P = (t, start, length) => C((t - start) / length);
const mix = (a, b, x) => a + (b - a) * x;
const out3 = (x) => 1 - (1 - x) ** 3,
  out5 = (x) => 1 - (1 - x) ** 5,
  in3 = (x) => x ** 3,
  io = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const back = (x) => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;
const rnd = (n) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return x - Math.floor(x);
};
const tl = (n, digits = 2) => n.toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
function put(el, { x = 0, y = 0, z = 0, s = 1, sx, sy, r = 0, rx = 0, ry = 0, o = 1, p = 0, blur } = {}) {
  el.style.opacity = o;
  el.style.visibility = o < 0.004 ? 'hidden' : 'visible';
  el.style.transform = `${p ? `perspective(${p}px) ` : ''}translate3d(${x}px, ${y}px, ${z}px) rotateX(${rx}deg) rotateY(${ry}deg) rotate(${r}deg) scale(${sx ?? s}, ${sy ?? s})`;
  if (blur !== undefined) el.style.filter = blur > 0.05 ? `blur(${blur}px)` : '';
}
const slam = (t, at, from = 2.3, d = 0.17) => {
  const after = t - at - d;
  return { s: after < 0 ? mix(from, 1, out3(P(t, at, d))) : 1 + 0.035 * Math.exp(-13 * after) * Math.sin(after * 46), o: P(t, at, 0.06) };
};
const rise = (t, at, by = 70, d = 0.5) => ({ y: mix(by, 0, out5(P(t, at, d))), o: P(t, at, d * 0.5) });
const pop = (t, at, d = 0.38) => ({ s: Math.max(0, back(P(t, at, d))), o: P(t, at, 0.08) });
const draw = (el, k) => {
  const length = el.getTotalLength();
  el.style.strokeDasharray = length;
  el.style.strokeDashoffset = length * (1 - k);
  el.style.visibility = k <= 0 ? 'hidden' : 'visible';
};
const OBELUS = (size, colour) =>
  `<svg class="obelus" width="${size}" height="${size}" viewBox="0 0 32 32"><g fill="${colour}"><rect class="bar" x="3" y="13.6" width="26" height="4.8" rx="2.4"/><circle class="dot1" cx="16" cy="6.4" r="3.5"/><circle class="dot2" cx="16" cy="25.6" r="3.5"/></g></svg>`;

const cam = document.getElementById('cam');
const scenes = [];
function scene(from, to, background, html, setup) {
  const el = document.createElement('section');
  el.className = 'scene';
  el.style.background = background;
  el.innerHTML = html;
  cam.append(el);
  scenes.push({ from, to, el, setup, q: (s) => el.querySelector(s), qa: (s) => [...el.querySelectorAll(s)] });
}

/* ---- The invoice ---- */
const LINES = [
  ['Ayran 200 ml', 'AYR-2', 160, 'adet', 11.25],
  ['Yoğurt 3 kg', 'YOG-3', 16, 'adet', 132.5],
  ['Günlük süt 1 l', 'SUT-1', 140, 'kutu', 36.9],
  ['Tereyağı 1 kg', 'TRY-1', 12, 'adet', 412],
  ['Kaşar peyniri 1 kg', 'KSR-1', 8, 'adet', 385],
  ['Krema 1 l', 'KRM-1', 10, 'adet', 186],
  ['Labne 500 g', 'LBN-5', 24, 'adet', 78],
  ['Yumurta 30’lu', 'YUM-30', 20, 'adet', 148],
];
const MILK = 2,
  AGREED = 34.5;
const net = LINES.reduce((sum, l) => sum + Math.round(l[2] * l[4] * 100) / 100, 0),
  vat = Math.round(net) / 100;
const cell = (value, right) =>
  `<span class="r"><span class="was" style="position:relative">${value}<i class="strike"></i></span><b class="hand">${right}</b></span>`;
const invoice = (
  id,
) => `<article class="inv" id="${id}"><header><div><h2>Örnek Süt A.Ş.</h2><p class="soft">Örnek Cadde 12, Bursa<br>Vergi no. 4000500060</p></div><p class="kind">Fatura</p></header>
  <dl><dt>Numara</dt><dt>Tarih</dt><dt>Vade</dt><dd>OSU2026000000118</dd><dd>10 Ara 2026</dd><dd>9 Oca 2027</dd></dl>
  <div class="row head"><span></span><span class="n" style="font-weight:400">Ürün</span><span class="r">Miktar</span><span class="r">Fiyat</span><span class="r" style="font-weight:400">Tutar</span></div>
  ${LINES.map(([name, code, count, unit, price], i) => `<div class="row" data-row="${i}"><i class="hl"></i><span class="m"></span><span class="n">${name}<small>${code}</small></span><span class="r">${count} ${unit}</span>${cell(tl(price), i === MILK ? tl(AGREED) : '')}${cell(tl(count * price), i === MILK ? tl(count * AGREED) : '')}</div>`).join('')}
  <div class="sum"><span>KDV hariç toplam</span><span>${tl(net)}</span><span>KDV %1</span><span>${tl(vat)}</span><b>Ödenecek</b><b>₺${tl(net + vat)}</b></div></article>`;
function invoiceParts(root) {
  const rows = [...root.querySelectorAll('[data-row]')],
    milk = rows[MILK],
    [price, total] = milk.querySelectorAll('.r .was');
  for (const i of root.querySelectorAll('.strike, .hand')) i.style.visibility = 'hidden';
  milk.querySelector('.m').innerHTML =
    `<span class="stampmark" style="position:absolute;left:4px;top:50%;margin-top:-22px">${OBELUS(44, 'var(--pen)')}</span>`;
  const spans = milk.querySelectorAll('.r');
  for (const s of spans) s.style.position = 'relative';
  return {
    root,
    rows,
    milk,
    others: [...root.querySelectorAll('header, dl, .head, .sum'), ...rows.filter((r) => r !== milk)],
    hl: milk.querySelector('.hl'),
    mark: milk.querySelector('.stampmark'),
    strikes: [price, total].map((e) => e.querySelector('.strike')),
    hands: [...milk.querySelectorAll('.hand')],
  };
}
/** How far the correction has come: marker, pen strokes, handwriting and the sign in the margin, each from 0 to 1. */
function correct(v, { hl = 0, strike = 0, hand = 0, mark = null, grow = 0 }) {
  v.milk.style.height = `${mix(74, 118, grow)}px`;
  v.milk.style.alignItems = 'center';
  v.hl.style.transform = `scaleX(${hl})`;
  v.strikes.forEach((e, i) => {
    const k = C(strike * 1.5 - i * 0.5);
    e.style.visibility = k > 0 ? 'visible' : 'hidden';
    e.style.transform = `scaleX(${k}) rotate(-1.2deg)`;
  });
  for (const w of v.milk.querySelectorAll('.was')) {
    w.style.top = `${-19 * grow}px`;
  }
  v.hands.forEach((e, i) => {
    const k = C(hand * 1.7 - i * 0.7);
    e.style.visibility = k > 0 ? 'visible' : 'hidden';
    e.style.top = '22px';
    e.style.right = i ? '12px' : '0';
    e.style.clipPath = `inset(-10px ${100 - 104 * k}% -10px -6px)`;
  });
  put(v.mark, mark ?? { o: 0 });
}

/* ---- 0:00 The game ---- */
scene(
  0,
  12.98,
  'var(--ground)',
  `
  <div class="fill" id="danger" style="background:radial-gradient(circle at 24% 55%, #a3281c, transparent 62%)"></div>
  <div class="fill" style="perspective:2400px"><div class="fill" id="paperA">${invoice('invA')}<div class="abs" id="torch" style="left:510px;top:-25px;width:900px;height:1130px;border-radius:5px"></div></div></div>
  <div class="fill" id="shade" style="background:linear-gradient(90deg, rgb(8 18 15 / .93) 20%, rgb(8 18 15 / .45))"></div>
  <div class="abs d" id="h1" style="left:120px;top:170px;font-size:196px">Bu faturada</div>
  <div class="abs d yellow" id="h2" style="left:112px;top:388px;font-size:292px;font-weight:900">336 TL’lik</div>
  <div class="abs d" id="h3" style="left:120px;top:706px;font-size:196px">bir hata var.</div>
  <div class="abs s" id="g1" style="left:120px;top:96px;font-size:66px">5 saniyeniz var.</div>
  <div class="abs d yellow" id="g2" style="left:116px;top:180px;font-size:150px">Bulun.</div>
  <svg class="abs" id="ring" style="left:170px;top:400px" width="560" height="560" viewBox="0 0 560 560"><circle cx="280" cy="280" r="240" fill="none" stroke="rgb(255 255 255 / .13)" stroke-width="26"/><circle id="arc" cx="280" cy="280" r="240" fill="none" stroke="var(--canary)" stroke-width="26" stroke-linecap="round" transform="rotate(-90 280 280)"/></svg>
  <div class="abs d" id="num" style="left:170px;top:400px;width:560px;height:560px;font-size:370px;font-weight:900;display:grid;place-items:center;letter-spacing:0">5</div>
  <div class="abs d" id="n1" style="left:112px;top:286px;font-size:122px">Bulamadınız<br>mı?</div>
  <div class="abs d yellow" id="n2" style="left:110px;top:566px;font-size:128px">Şaşırmayın.</div>
  <p class="note">Örnek fatura. Şirketler ve tutarlar kurgudur.</p>`,
  ({ q }) => {
    const v = invoiceParts(q('#invA')),
      paper = q('#paperA'),
      arc = q('#arc'),
      length = arc.getTotalLength(),
      note = q('.note');
    return (t) => {
      const go = io(P(t, 3.45, 0.75)),
        drift = t / 13;
      put(paper, {
        x: mix(260, 405, go),
        y: mix(40, 0, go),
        rx: mix(38, 0, go),
        r: mix(-15 + drift * 4, 1.4 - drift * 0.6, go),
        s: mix(1.28 + drift * 0.05, 0.905, go),
      });
      q('#shade').style.opacity = 1 - go * 0.98;
      const gone = in3(P(t, 3.35, 0.3));
      [
        ['#h1', -0.06],
        ['#h2', 1.32],
        ['#h3', 2.5],
      ].forEach(([id, at], i) => {
        const k = slam(t, at);
        put(q(id), { ...k, x: -gone * (700 + i * 160), o: k.o * (1 - gone) });
        q(id).style.transformOrigin = '0 60%';
      });
      const out = P(t, 10.62, 0.18);
      put(q('#g1'), { ...rise(t, 3.72), o: P(t, 3.72, 0.25) * (1 - out) });
      {
        const k = slam(t, 5.14, 1.9);
        put(q('#g2'), { ...k, o: k.o * (1 - out) });
        q('#g2').style.transformOrigin = '0 60%';
      }
      const left = C(COUNT + 5 - t, 0, 5),
        n = Math.ceil(left - 1e-6),
        beat = t - (COUNT + 5 - Math.max(n, 0)),
        late = P(t, COUNT + 3, 2);
      put(q('#ring'), { ...pop(t, COUNT - 0.35), o: P(t, COUNT - 0.35, 0.1) * (1 - out) });
      arc.style.strokeDasharray = length;
      arc.style.strokeDashoffset = length * (1 - left / 5);
      arc.style.stroke = late > 0 ? '#ff6a4f' : 'var(--canary)';
      q('#num').textContent = String(n);
      put(q('#num'), { s: t < COUNT ? pop(t, COUNT - 0.3).s : 1 + 0.32 * Math.exp(-9 * beat), o: P(t, COUNT - 0.3, 0.1) * (1 - out) });
      q('#num').style.color = late > 0 ? '#ff8b72' : 'var(--text)';
      q('#danger').style.opacity =
        late * (0.35 + 0.4 * Math.exp(-4 * (t % 1))) * (1 - P(t, 10.75, 0.6)) + 0.75 * Math.exp(-5 * Math.max(0, t - 10.6)) * P(t, 10.6, 0.01);
      // A torch wanders over the lines, like eyes that search.
      const path = [
          [0.3, 0.38],
          [0.7, 0.62],
          [0.35, 0.72],
          [0.75, 0.46],
          [0.4, 0.55],
          [0.62, 0.8],
          [0.5, 0.5],
        ],
        u = C((t - COUNT) / 5) * (path.length - 1),
        i = Math.min(path.length - 2, Math.floor(u)),
        f = io(u - i),
        on = P(t, COUNT - 0.2, 0.3) * (1 - P(t, 10.5, 0.2));
      q('#torch').style.background =
        `radial-gradient(circle 330px at ${mix(path[i][0], path[i + 1][0], f) * 100}% ${mix(path[i][1], path[i + 1][1], f) * 100}%, transparent 45%, rgb(12 26 22 / ${0.36 * on}) 100%)`;
      [
        ['#n1', VO.a3 + 0.02, 1.7],
        ['#n2', VO.a3 + 1.38, 2],
      ].forEach(([id, at, from]) => {
        put(q(id), slam(t, at, from));
        q(id).style.transformOrigin = '0 60%';
      });
      note.style.opacity = P(t, 4.3, 0.4);
      correct(v, {});
    };
  },
);

/* ---- 0:13 The red pen ---- */
scene(
  12.98,
  21.6,
  'var(--ground)',
  `
  <div class="fill" id="paperB">${invoice('invB')}</div>
  <div class="abs" id="topshade" style="left:0;right:0;top:-200px;height:610px;background:linear-gradient(180deg, rgb(8 18 15 / .97) 84%, transparent)"></div><div class="abs" id="lowshade" style="left:0;right:0;top:600px;height:600px;background:linear-gradient(180deg, transparent, rgb(8 18 15 / .92) 45%)"></div>
  <div class="abs d" id="b1" style="left:110px;top:64px;font-size:116px">Anlaştığınız fiyat</div>
  <div class="abs d" id="b2" style="left:110px;top:186px;font-size:116px"><span style="position:relative">faturada yazmaz.<i class="strike" id="u" style="top:104%;height:12px;background:var(--canary);left:0;right:0"></i></span></div>
  <div class="card" id="deal" style="left:120px;top:588px;width:760px;height:352px;padding:40px 48px;border-top:16px solid #2c7a5b">
    <p class="s" style="font-size:34px;color:#2c7a5b">Sizin anlaşmanız</p><p class="s" style="font-size:40px;margin-top:6px">Günlük süt, kutu fiyatı</p><p class="d" style="font-size:138px;font-weight:900;margin-top:10px">34,50 TL</p></div>
  <div class="card" id="billed" style="right:120px;top:588px;width:760px;height:352px;padding:40px 48px;border-top:16px solid var(--pen)">
    <p class="s" style="font-size:34px;color:var(--pen)">Faturadaki</p><p class="s" style="font-size:40px;margin-top:6px">Günlük süt, kutu fiyatı</p><p class="d" style="font-size:138px;font-weight:900;margin-top:10px;color:var(--pen)">36,90 TL</p></div>`,
  ({ q }) => {
    const v = invoiceParts(q('#invB')),
      paper = q('#paperB');
    return (t) => {
      const up = io(P(t, 16.1, 0.6)),
        dy = v.milk.offsetTop + 40 - 565,
        z = io(P(t, 12.98, 0.95)),
        s = mix(0.905, 1.86, z) + 0.012 * (t - 13);
      put(paper, { x: mix(405, 0, z), y: mix(0, mix(474, 336, up) - 540 - s * dy, z), r: mix(0.8, 0, z), s });
      for (const e of v.others) e.style.opacity = 1 - 0.7 * z;
      q('#topshade').style.opacity = z;
      q('#lowshade').style.opacity = z;
      q('#topshade').style.transform = `translateY(${-138 * up}px)`;
      q('#lowshade').style.transform = `translateY(${-90 * up}px)`;
      const away = P(t, 16.05, 0.25);
      [
        ['#b1', VO.b1 + 0.14],
        ['#b2', VO.b1 + 1.62],
      ].forEach(([id, at]) => {
        const k = rise(t, at, 60, 0.4);
        put(q(id), { ...k, o: k.o * (1 - away) });
      });
      q('#u').style.transform = `scaleX(${out3(P(t, VO.b1 + 1.8, 0.4))})`;
      const c = back(P(t, VO.b2 + 0.12, 0.5));
      put(q('#deal'), { x: mix(-1000, 0, c), r: mix(-10, -2.2, c), o: P(t, VO.b2 + 0.1, 0.1) });
      const d = back(P(t, VO.b2 + 3.08, 0.45));
      put(q('#billed'), { x: mix(1000, 0, d), r: mix(10, 1.8, d), o: P(t, VO.b2 + 3.06, 0.1) });
      correct(v, {
        hl: out3(P(t, 19.5, 0.4)),
        strike: out3(P(t, 20.05, 0.35)),
        hand: P(t, 20.4, 0.62),
        grow: io(P(t, 19.7, 0.4)),
        mark: t > 21 ? slam(t, 21, 3.4, 0.15) : null,
      });
    };
  },
);

/* ---- 0:21 How small things grow ---- */
scene(
  21.6,
  25.75,
  'var(--deep)',
  `
  <div class="abs s" id="c1" style="left:0;right:0;top:190px;text-align:center;font-size:76px;color:var(--text2)">Kutu başına fark</div>
  <div class="abs d yellow" id="c2" style="left:0;right:0;top:320px;text-align:center;font-size:400px;font-weight:900">2,40 TL</div>
  <div class="abs d" id="c3" style="left:0;right:0;top:440px;text-align:center;font-size:190px">Kimse fark etmez.</div>`,
  ({ q }) =>
    (t) => {
      const small = io(P(t, VO.c1 + 2.0, 0.55));
      put(q('#c1'), { ...rise(t, 21.72, 40), o: P(t, 21.72, 0.2) * (1 - P(t, 23.7, 0.25)) });
      const k = slam(t, 21.95, 1.6, 0.2);
      put(q('#c2'), { s: k.s * mix(1, 0.06, small), o: k.o * mix(1, 0.65, small), x: mix(0, 640, small), y: mix(0, 330, small) });
      put(q('#c3'), rise(t, VO.c1 + 2.18, 60, 0.45));
    },
);

const CARTON =
  '<svg width="88" height="140" viewBox="0 0 88 140"><path d="M10 40 24 12h40l14 28v96H10Z" fill="#fff"/><path d="M10 40 24 12h40l14 28Z" fill="#dfeaf2"/><path d="M24 4h40v10H24Z" fill="#c8d8e4"/><path d="M10 74h68v36H10Z" fill="#2f7fc4"/><circle cx="44" cy="92" r="11" fill="#fff"/><path d="M10 40h68v96H10Z" fill="none" stroke="#b7cbd9" stroke-width="2"/></svg>';
scene(
  25.75,
  28.75,
  'var(--sky)',
  `
  <div class="fill" id="cartons">${Array.from({ length: 140 }, (_, i) => `<div class="abs" style="left:${(i % 20) * 96 + 4}px;top:${Math.floor(i / 20) * 154 + 6}px">${CARTON}</div>`).join('')}</div>
  <div class="abs" id="m1" style="left:510px;top:120px;width:900px;padding:26px 0 34px;text-align:center;background:var(--ground);border-radius:24px"><span class="d" style="font-size:134px">140 kutuda</span></div>
  <div class="abs" id="m2" style="left:210px;top:420px;width:1500px;height:480px;display:grid;place-items:center;background:var(--canary);color:var(--canary-ink);border-radius:36px;box-shadow:0 50px 100px -30px rgb(10 40 60 / .6)"><span class="d" style="font-size:372px;font-weight:900">336 TL</span></div>`,
  ({ q, qa }) => {
    const boxes = qa('#cartons > div');
    return (t) => {
      boxes.forEach((e, i) => put(e, pop(t, 25.8 + rnd(i) * 0.95, 0.26)));
      put(q('#cartons'), { s: 1 + 0.03 * P(t, 25.75, 3) });
      put(q('#m1'), slam(t, VO.c2 + 0.28, 1.6));
      const k = slam(t, 27.2, 2.6);
      put(q('#m2'), { ...k, r: -2.5 });
    };
  },
);

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const mini = (extra = '') =>
  `<i class="t"></i>${[86, 70, 100, 78, 92, 64, 84].map((w, i) => `<i class="${i === 2 ? 'hot' : ''}" style="${i === 2 ? '' : `width:${w}%`}"></i>`).join('')}${extra}`;
const stampAt = (i) => 28.98 + i * 0.176;
scene(
  28.75,
  35.45,
  'var(--ground)',
  `
  <div class="abs s" id="y0" style="left:120px;top:78px;font-size:64px;color:var(--text2)">Her ay tekrarlanırsa</div>
  <div class="abs d yellow" id="y1" style="right:120px;top:48px;font-size:150px;font-weight:900"></div>
  ${MONTHS.map((m, i) => `<div class="month" style="position:absolute;left:${126 + (i % 6) * 290}px;top:${250 + Math.floor(i / 6) * 390}px;width:210px"><div class="mini" style="position:relative;transform:none;margin:0 auto">${mini(`<span class="mk" style="position:absolute;left:38px;top:62px">${OBELUS(112, 'var(--pen)')}</span>`)}</div><p class="s" style="text-align:center;margin-top:14px;font-size:32px">${m}</p></div>`).join('')}
  <div class="fill" id="flood" style="background:var(--canary);color:var(--canary-ink)">
    <div class="abs s" id="y2" style="left:0;right:0;top:150px;text-align:center;font-size:88px;font-weight:640">Yılda</div>
    <div class="abs d" id="y3" style="left:0;right:0;top:290px;text-align:center;font-size:384px;font-weight:900">4.032 TL</div>
    <div class="abs d" id="y4" style="left:0;right:0;top:742px;text-align:center;font-size:136px">Tek bir satırdan.</div>
    <p class="abs" id="y5" style="left:0;right:0;bottom:42px;text-align:center;font-size:28px">Örnek hesap: kutu başına 2,40 TL × 140 kutu × 12 ay</p></div>`,
  ({ q, qa }) => {
    const months = qa('.month'),
      marks = qa('.mk');
    return (t) => {
      put(q('#y0'), rise(t, 28.8, 40, 0.3));
      let done = 0;
      months.forEach((e, i) => {
        put(e, { ...pop(t, 28.72 + i * 0.03, 0.26) });
        const at = stampAt(i);
        if (t >= at) done = i + 1;
        put(marks[i], t >= at ? { ...slam(t, at, 2.8, 0.1), r: -8 + rnd(i) * 16 } : { o: 0 });
      });
      q('#y1').textContent = `${tl(336 * done, 0)} TL`;
      put(q('#y1'), { s: 1 + 0.12 * Math.exp(-14 * Math.max(0, t - stampAt(Math.max(0, done - 1)))), o: P(t, 28.9, 0.1) });
      q('#y1').style.transformOrigin = '100% 50%';
      const f = in3(P(t, 31.02, 0.26));
      q('#flood').style.clipPath = `circle(${f * 125}% at 88% 78%)`;
      q('#flood').style.visibility = f > 0 ? 'visible' : 'hidden';
      const bye = P(t, 35.0, 0.3);
      const up = (k) => ({ ...k, o: k.o * (1 - bye), y: (k.y ?? 0) - 60 * in3(bye) });
      put(q('#y2'), up(rise(t, 31.2, 40, 0.3)));
      put(q('#y3'), up(slam(t, 31.2, 2)));
      put(q('#y4'), up(slam(t, VO.c3 + 3.66, 1.7)));
      put(q('#y5'), up(rise(t, 32.2, 20, 0.4)));
    };
  },
);

/* ---- 0:35 The name ---- */
const CHECKED = [
  ...LINES.filter((_, i) => i !== MILK).map(([name, , count, , price]) => [name, tl(count * price)]),
  ['Beyaz peynir 1 kg', '1.140,00'],
  ['Kefir 1 l', '960,00'],
  ['Lor 500 g', '780,00'],
  ['Süt tozu 1 kg', '540,00'],
];
scene(
  35.45,
  43.2,
  'var(--ground)',
  `
  <div class="fill" id="ledger">${CHECKED.map(([name, amount], i) => `<div class="abs s line" style="left:0;right:0;top:${i * 90}px;height:90px;border-bottom:2px solid rgb(255 255 255 / .06);font-size:27px;line-height:88px"><i class="fill glow" style="background:linear-gradient(90deg, var(--canary), transparent 30%, transparent 70%, var(--canary))"></i><svg class="abs" style="left:40px;top:27px" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="var(--mint)" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12.500 5.500 5.500L20 6.500"/></svg><span class="abs" style="left:92px">${name}</span><span class="abs" style="right:44px">${amount}</span></div>`).join('')}
    <div class="abs s" id="found" style="left:0;right:0;top:990px;height:90px;background:var(--canary);color:var(--canary-ink);font-size:38px;line-height:86px;transform-origin:0 50%"><span class="abs" id="sign2" style="left:34px;top:19px">${OBELUS(52, 'var(--pen)')}</span><span class="abs" style="left:112px;font-weight:700">Günlük süt 1 l</span><span class="abs" style="left:0;right:0;text-align:center">34,50 yerine 36,90</span><span class="abs" style="right:44px;font-weight:750;color:var(--pen)">336,00 TL fazla</span></div></div>
  <div class="abs d" id="word" style="left:640px;top:328px;font-size:290px;font-weight:720;clip-path:inset(-40px 0 -80px 0)"><span style="display:inline-block">Obelus</span></div>
  <div class="abs" id="tile" style="background:var(--canary)"></div>
  <svg class="abs" id="sign" style="left:810px;top:390px" width="300" height="300" viewBox="0 0 32 32"><g fill="var(--canary-ink)"><rect class="bar" x="6" y="14" width="20" height="4" rx="2"/><circle class="dot1" cx="16" cy="8.4" r="2.9"/><circle class="dot2" cx="16" cy="23.6" r="2.9"/></g></svg>
  <div class="abs d" id="t1" style="left:0;right:0;top:730px;text-align:center;font-size:92px;font-weight:640">Tedarikçi faturalarınızı</div>
  <div class="abs d yellow" id="t2" style="left:0;right:0;top:840px;text-align:center;font-size:92px;font-weight:640">satır satır kontrol eder.</div>`,
  ({ q, qa }) => {
    const lines = qa('.line'),
      tile = q('#tile'),
      sign = q('#sign'),
      [bar, one, two] = ['.bar', '.dot1', '.dot2'].map((s) => sign.querySelector(s));
    return (t) => {
      const k = io(P(t, 35.45, 0.62)),
        aside = io(P(t, 36.95, 0.6)),
        w = mix(1920, 300, k),
        h = mix(1080, 300, k),
        x = mix(960, 960, k) - 535 * aside,
        y = mix(540, 540, k) - 60 * aside;
      Object.assign(tile.style, {
        width: `${w}px`,
        height: `${h}px`,
        left: `${x - w / 2}px`,
        top: `${y - h / 2}px`,
        borderRadius: `${mix(0, 66, k)}px`,
      });
      put(sign, { x: -535 * aside, y: -60 * aside });
      bar.setAttribute('width', 20 * out5(P(t, 36.02, 0.24)));
      bar.style.visibility = t > 36.02 ? 'visible' : 'hidden';
      const d1 = P(t, 36.34, 0.28),
        d2 = P(t, 36.58, 0.28);
      one.setAttribute('cy', mix(-8, 8.4, back(d1)));
      two.setAttribute('cy', mix(40, 23.6, back(d2)));
      one.style.opacity = d1 > 0 ? 1 : 0;
      two.style.opacity = d2 > 0 ? 1 : 0;
      sign.style.overflow = 'hidden';
      const s = q('#word > span');
      q('#word').style.visibility = aside > 0.15 ? 'visible' : 'hidden';
      s.style.transform = `translateX(${mix(-105, 0, out5(P(t, 37.05, 0.75)))}%)`;
      put(q('#t1'), rise(t, 38.3, 70, 0.5));
      put(q('#t2'), rise(t, 39.35, 70, 0.5));
      const bye = in3(P(t, 42.85, 0.35));
      q('#ledger').style.opacity = P(t, 36.6, 0.8) * (1 - bye);
      lines.forEach((e, i) => {
        const at = 39.6 + i * 0.2,
          k = P(t, at, 0.1);
        e.children[0].style.opacity = k * 0.42 * Math.exp(-6 * Math.max(0, t - at));
        put(e.children[1], { s: k ? back(P(t, at, 0.22)) : 0, o: k });
        e.children[2].style.opacity = e.children[3].style.opacity = mix(0.22, 0.62, k);
      });
      put(q('#found'), { sx: out3(P(t, 42, 0.2)), sy: 1, o: t >= 42 ? 1 : 0 });
      put(q('#sign2'), slam(t, 42.12, 3, 0.14));
      for (const id of ['#word', '#tile', '#sign', '#t1', '#t2']) {
        q(id).style.opacity = Number(q(id).style.opacity || 1) * (1 - bye);
      }
    };
  },
);

/* ---- 0:43 What goes in ---- */
const FILES = Array.from({ length: 46 }, (_, i) => ({
  at: 43.45 + i * 0.074 + rnd(i) * 0.06,
  x: (rnd(i + 50) - 0.5) * 1500,
  r: (rnd(i + 90) - 0.5) * 110,
  zip: i % 11 === 5,
}));
scene(
  43.2,
  47.9,
  'linear-gradient(120deg, #10241e, #0c1a16)',
  `
  <div class="abs d" id="u1" style="left:120px;top:250px;font-size:112px">E‑faturalarınızı<br>yükleyin.</div>
  <div class="abs s" id="u2" style="left:124px;top:560px;font-size:58px;color:var(--text2)">Tek tek</div>
  <div class="abs s" id="u3" style="left:124px;top:632px;font-size:58px" >ya da yüzlercesini bir arada.</div>
  <div class="abs" id="chips" style="left:124px;top:770px;display:flex;gap:20px;font-size:36px;font-weight:620">${['e‑Fatura XML', 'ZIP'].map((c) => `<span style="padding:16px 30px;border:3px solid var(--canary);border-radius:99px;color:var(--canary)">${c}</span>`).join('')}</div>
  <div class="abs" id="zone" style="left:1150px;top:190px;width:640px;height:700px;border:6px dashed #6c8278;border-radius:36px;background:rgb(255 255 255 / .035);display:grid;place-content:center;justify-items:center;gap:34px"><svg width="170" height="170" viewBox="0 0 24 24" fill="none" stroke="var(--canary)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v11m0 0 4-4m-4 4-4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg><p class="d" id="many" style="font-size:112px;font-weight:900">0</p><p class="s" style="font-size:40px;color:var(--text2);margin-top:-26px">fatura okundu</p></div>
  ${FILES.map((f, i) => `<div class="file mini" data-i="${i}" style="left:1375px;top:400px;${f.zip ? 'background:var(--canary);' : ''}">${f.zip ? '<p class="d" style="font-size:64px;text-align:center;margin-top:62px;color:var(--canary-ink)">ZIP</p>' : mini()}</div>`).join('')}`,
  ({ q, qa }) => {
    const files = qa('.file');
    return (t) => {
      put(q('#u1'), rise(t, VO.e1 + 0.1, 80, 0.5));
      put(q('#u2'), rise(t, VO.e1 + 1.95, 50, 0.35));
      put(q('#u3'), rise(t, VO.e1 + 2.5, 50, 0.4));
      put(q('#chips'), rise(t, 45.1, 40, 0.4));
      let landed = 0;
      files.forEach((e, i) => {
        const f = FILES[i],
          k = P(t, f.at, 0.9);
        if (k >= 1) landed += f.zip ? 48 : 1;
        const a = in3(k);
        put(e, { x: f.x * (1 - out3(k)), y: mix(-900, 30, k ** 1.5), r: f.r * (1 - k), s: mix(1.05, 0.12, a), o: k > 0 && k < 1 ? 1 : 0 });
      });
      q('#many').textContent = String(landed);
      const p = pop(t, 43.25, 0.4);
      put(q('#zone'), { s: p.s * (1 + 0.012 * Math.sin(t * 21) * P(t, 43.9, 0.2)), o: p.o });
    };
  },
);

/* ---- 0:48 The questions ---- */
scene(
  47.9,
  50.4,
  'var(--deep)',
  `
  <div class="abs d" id="q14" style="left:0;right:0;top:176px;text-align:center;font-size:750px;font-weight:900;color:var(--canary);letter-spacing:-.05em">14</div>
  <div class="abs d" id="qa" style="left:110px;top:58px;font-size:120px">Her faturaya</div>
  <div class="abs d" id="qb" style="right:110px;bottom:52px;font-size:120px">soru sorar.</div>`,
  ({ q }) =>
    (t) => {
      q('#q14').textContent = String(Math.round(mix(1, 14, out3(P(t, 47.95, 0.75)))));
      put(q('#q14'), { ...slam(t, 47.92, 1.5, 0.22), y: 0 });
      const z = in3(P(t, 50.12, 0.28));
      q('#q14').style.transform += ` scale(${1 + z * 2.2})`;
      put(q('#qa'), { ...rise(t, 48.05, -60, 0.4), o: P(t, 48.05, 0.2) * (1 - z) });
      put(q('#qb'), { ...rise(t, 49.1, 60, 0.4), o: P(t, 49.1, 0.2) * (1 - z) });
    },
);
const dots = (n, dark) =>
  `<div class="abs" style="left:112px;bottom:74px;display:flex;gap:14px;align-items:center">${Array.from({ length: 14 }, (_, i) => `<span style="width:${i === n ? 58 : 20}px;height:20px;border-radius:10px;background:${dark};opacity:${i <= n ? 1 : 0.22}"></span>`).join('')}</div>`;
const SIZES = [158, 146, 126, 136, 142];
function question(n, from, background, ink, lines, picture, setup) {
  scene(
    from,
    from + 2.4 + (n === 4 ? 0 : 0.3),
    background,
    `<div class="fill inner" style="background:${background};color:${ink}"><div class="abs d" style="left:108px;top:250px;font-size:${SIZES[n]}px;line-height:1.04">${lines.map((l) => `<span class="ln" style="display:block">${l}</span>`).join('')}</div>${dots(n, ink)}${picture}</div>`,
    (tools) => {
      const inner = tools.q('.inner'),
        text = tools.qa('.ln'),
        paint = setup(tools);
      return (t) => {
        const k = out5(P(t, from, 0.36));
        inner.style.transform = `translateX(${mix(1920, 0, k)}px)`;
        tools.el.style.background = 'transparent';
        text.forEach((e, i) => put(e, { x: mix(260, 0, out5(P(t, from + 0.05 + i * 0.07, 0.55))) }));
        paint(t, from);
      };
    },
  );
}
question(
  0,
  50.4,
  'var(--canary)',
  '#242007',
  ['Fiyat', 'yüksek mi?'],
  `<svg class="abs" style="left:960px;top:190px" width="860" height="700" viewBox="0 0 860 700" fill="none"><path id="step" d="M20 560H250V450H470V300H690V130H830" stroke="#242007" stroke-width="26" stroke-linejoin="round"/><path d="M20 560H830" stroke="#242007" stroke-width="7" stroke-dasharray="4 26" stroke-linecap="round" opacity=".5"/></svg><p class="abs d" id="was" style="left:985px;top:780px;font-size:84px">34,50</p><p class="abs d" id="now" style="left:1490px;top:150px;font-size:124px;font-weight:900;color:var(--pen)">36,90</p>`,
  ({ q }) =>
    (t, a) => {
      draw(q('#step'), out3(P(t, a + 0.3, 0.8)));
      put(q('#was'), rise(t, a + 0.3, 30, 0.3));
      put(q('#now'), slam(t, a + 1.0, 2.2));
    },
);
question(
  1,
  52.8,
  'var(--paper)',
  '#1b2621',
  ['Aynı fatura', 'iki kez mi?'],
  `<div class="mini" id="d1" style="left:1240px;top:250px;zoom:2.05;transform-origin:50% 50%"></div><div class="mini" id="d2" style="left:1240px;top:250px;zoom:2.05"></div><div class="stamp" id="st" style="left:1050px;top:470px">MÜKERRER</div>`,
  ({ q }) => {
    for (const id of ['#d1', '#d2']) {
      const e = q(id);
      e.innerHTML = mini();
      e.style.left = '615px';
      e.style.top = '132px';
    }
    return (t, a) => {
      const k = io(P(t, a + 0.35, 0.65));
      put(q('#d1'), { x: mix(-125, -14, k), y: mix(18, 0, k), r: mix(-12, -2, k) });
      put(q('#d2'), { x: mix(125, 14, k), y: mix(-18, 0, k), r: mix(12, 2.5, k) });
      const s = slam(t, a + 1.15, 3, 0.13);
      put(q('#st'), { ...s, r: -11 });
    };
  },
);
question(
  2,
  55.2,
  'var(--sky)',
  '#12303f',
  ['İskonto', 'unutuldu mu?'],
  `<div class="card" id="disc" style="left:1130px;top:250px;width:660px;height:540px;padding:52px 56px;font-size:46px"><p style="display:flex;justify-content:space-between"><span>Ara toplam</span><b>8.400,00</b></p><p style="display:flex;justify-content:space-between;margin-top:26px;position:relative"><span>İskonto %10</span><b id="zero" style="color:var(--pen)">0,00</b><i class="strike" id="zs" style="left:auto;width:120px;right:-10px"></i></p><p style="display:flex;justify-content:space-between;margin-top:26px;padding-top:26px;border-top:4px solid #1b2621"><b>Toplam</b><b>8.400,00</b></p><p class="d" id="miss" style="font-style:italic;font-weight:640;color:var(--pen);font-size:64px;margin-top:56px;text-align:right">−840,00 nerede?</p></div>`,
  ({ q }) =>
    (t, a) => {
      put(q('#disc'), { ...pop(t, a + 0.18, 0.4), r: 2.4 });
      q('#zs').style.transform = `scaleX(${out3(P(t, a + 0.85, 0.22))})`;
      const k = P(t, a + 1.0, 0.5);
      q('#miss').style.clipPath = `inset(-20px ${100 - 104 * k}% -20px -10px)`;
    },
);
const BOTTLE = (h, colour) =>
  `<svg width="260" height="560" viewBox="0 0 260 560"><path d="M92 20h76v64c0 34 72 54 72 128v300a36 36 0 0 1-36 36H56a36 36 0 0 1-36-36V212c0-74 72-94 72-128Z" fill="#fff"/><path d="M20 ${552 - h}h220v${h - 40}a36 36 0 0 1-36 36H56a36 36 0 0 1-36-36Z" fill="${colour}"/><path d="M84 6h92v34H84Z" fill="#1c5c44"/></svg>`;
question(
  3,
  57.6,
  'var(--mint)',
  '#0f3325',
  ['Paket', 'küçüldü mü?'],
  `<div class="abs" id="p1" style="left:1130px;top:180px">${BOTTLE(400, '#f0c94a')}</div><div class="abs" id="p2" style="left:1490px;top:180px;transform-origin:50% 100%">${BOTTLE(400, '#f0c94a')}</div><p class="abs d" id="l1" style="left:1110px;width:300px;text-align:center;top:500px;font-size:88px;font-weight:900">5 l</p><p class="abs d" id="l2" style="left:1470px;width:300px;text-align:center;top:530px;font-size:64px;font-weight:900;color:var(--pen)">4,5 l</p><p class="abs d" id="same" style="left:1110px;width:660px;text-align:center;top:800px;font-size:86px">Aynı fiyat.</p>`,
  ({ q }) =>
    (t, a) => {
      put(q('#p1'), rise(t, a + 0.15, 120, 0.4));
      const s = io(P(t, a + 0.7, 0.45));
      q('#p2').style.transformOrigin = '50% 100%';
      put(q('#p2'), { ...rise(t, a + 0.25, 120, 0.4), s: mix(1, 0.84, s) });
      put(q('#l1'), rise(t, a + 0.3, 40, 0.3));
      q('#l2').textContent = s > 0.5 ? '4,5 l' : '5 l';
      q('#l2').style.color = s > 0.5 ? 'var(--pen)' : 'inherit';
      put(q('#l2'), { ...rise(t, a + 0.4, 40, 0.3), s: 1 + 0.3 * Math.exp(-9 * Math.abs(t - a - 0.95)) });
      put(q('#same'), slam(t, a + 1.3, 1.6));
    },
);
question(
  4,
  60.0,
  'var(--rose)',
  '#3a120b',
  ['Yeni ücret', 'mi eklendi?'],
  `<div class="card" id="fee" style="left:1090px;top:230px;width:720px;height:580px;padding:44px 52px;font-size:42px;overflow:hidden">${[
    ['Teslimat', '120,00'],
    ['Paketleme', '85,00'],
  ]
    .map(
      ([a, b]) =>
        `<p style="display:flex;justify-content:space-between;padding:24px 0;border-bottom:2px solid #d3d7c8"><span>${a}</span><b>${b}</b></p>`,
    )
    .join(
      '',
    )}<p id="new" style="display:flex;justify-content:space-between;padding:26px 24px;margin:0 -24px;background:var(--mark);border-radius:8px"><b>Yakıt ek ücreti</b><b>185,00</b></p><p class="d" id="who" style="font-style:italic;font-weight:640;color:var(--pen);font-size:58px;margin-top:54px">Bunu kim onayladı?</p></div><p class="abs s" id="rest" style="right:112px;bottom:70px;font-size:44px;font-weight:660">ve 9 soru daha</p>`,
  ({ q }) =>
    (t, a) => {
      put(q('#fee'), { ...pop(t, a + 0.18, 0.4), r: -2 });
      const k = back(P(t, a + 0.75, 0.4));
      put(q('#new'), { x: mix(820, 0, k) });
      const w = P(t, a + 1.15, 0.5);
      q('#who').style.clipPath = `inset(-20px ${100 - 104 * w}% -20px -10px)`;
      put(q('#rest'), rise(t, a + 1.45, 30, 0.35));
    },
);

/* ---- 1:02 What comes out ---- */
const LETTER = [
  'Sayın Örnek Süt A.Ş. yetkilileri,',
  'Son faturalarınızı anlaşmalarımızla karşılaştırdık ve aşağıdaki farkları tespit ettik.',
  'Günlük süt 1 l: anlaşılan fiyat ₺34,50, faturalanan ₺36,90. Fark: ₺336,00.',
  'Farkın en geç 12 Ocak 2027 tarihine kadar düzeltilmesini rica ederiz.',
  'Saygılarımızla, Örnek Kafe Ltd. Şti.',
];
scene(
  62.4,
  69.35,
  'radial-gradient(circle at 60% 40%, #1c3a31, #0a1512 75%)',
  `
  <div class="fill" style="perspective:2600px"><div class="window" id="win" style="left:240px;top:90px;width:1440px;height:900px"><img src="img/fatura.png" alt=""><div class="abs" id="box" style="left:990px;top:166px;width:408px;height:582px;border:7px solid var(--canary);border-radius:18px"></div></div></div>
  <div class="abs d" id="r1" style="left:0;right:0;bottom:40px;text-align:center;font-size:104px"><span style="background:var(--ground);padding:10px 44px 22px;border-radius:24px">Hatayı <span class="yellow">hesabıyla</span> gösterir.</span></div>
  <div class="card" id="letter" style="left:560px;top:70px;width:800px;height:900px;padding:66px 70px;font-size:35px;line-height:1.5;background:#fbfaf5;border-radius:8px"><p class="d" style="font-size:46px;font-weight:720;margin-bottom:34px;letter-spacing:-.02em;white-space:normal">Fiyat farkı düzeltme talebi</p>${LETTER.map((l) => `<p class="tp" style="margin-bottom:26px" data-text="${l}"></p>`).join('')}</div>
  <svg class="abs" id="trail" style="left:0;top:0" width="1920" height="1080" fill="none"><path id="way" d="M960 560C1150 640 1240 330 1420 380S1700 300 1990 40" stroke="var(--canary)" stroke-width="7" stroke-dasharray="4 24" stroke-linecap="round"/></svg>
  <svg class="abs" id="plane" style="left:-90px;top:-90px" width="180" height="180" viewBox="0 0 24 24"><path d="M2 11 22 2 14 22l-3.6-7.4Z" fill="#fbfaf5"/><path d="M22 2 10.400 14.600 9.500 21l3-3.100Z" fill="#c9cfc3"/></svg>
  <div class="abs d" id="r2" style="left:0;right:0;top:800px;text-align:center;font-size:150px">Siz gönderirsiniz.</div>`,
  ({ q, qa }) => {
    const lines = qa('.tp'),
      full = LETTER.join('').length,
      way = q('#way'),
      length = way.getTotalLength();
    return (t) => {
      const a = io(P(t, 62.4, 1.0)),
        zoom = io(P(t, 63.15, 0.85)),
        off = io(P(t, 64.5, 0.6));
      put(q('#win'), {
        rx: mix(24, 5, a) * (1 - zoom),
        ry: mix(-34, -14, a) * (1 - zoom * 0.7),
        r: mix(5, 1.5, a) * (1 - zoom),
        s: mix(mix(0.72, 0.94, a), 1.27, zoom) - off * 0.3,
        x: mix(mix(500, 0, a), -140, zoom) - off * 420,
        y: mix(mix(160, 0, a), -96, zoom) + off * 60,
        o: P(t, 62.4, 0.15) * (1 - 0.75 * off),
      });
      put(q('#box'), { s: mix(1.16, 1, out5(P(t, 63.6, 0.3))), o: P(t, 63.6, 0.12) });
      put(q('#r1'), { ...rise(t, 62.95, 70, 0.4), o: P(t, 62.95, 0.2) * (1 - P(t, 64.45, 0.2)) });
      const l = back(P(t, 64.55, 0.55)),
        fold = in3(P(t, 67.72, 0.42));
      put(q('#letter'), { y: mix(1100, 0, l), r: mix(9, -1.5, l) + fold * 40, s: 1 - fold * 0.93, o: t > 64.5 && t < 68.14 ? 1 : 0 });
      let left = Math.floor(P(t, 64.95, 2.35) * full);
      for (const e of lines) {
        const text = e.dataset.text;
        e.textContent = text.slice(0, Math.max(0, left));
        left -= text.length;
      }
      const f = io(P(t, 68.05, 1.15)),
        at = way.getPointAtLength(length * f),
        to = way.getPointAtLength(Math.min(length, length * f + 8));
      q('#plane').style.opacity = t > 68.05 ? 1 : 0;
      q('#plane').style.transform =
        `translate(${at.x}px, ${at.y}px) rotate(${Math.atan2(to.y - at.y, to.x - at.x) * 57.3 + 38}deg) scale(${mix(0.6, 1.25, P(t, 68.05, 0.3))})`;
      q('#trail').style.clipPath = `inset(0 ${1920 - at.x}px 0 0)`;
      q('#trail').style.opacity = t > 68.05 ? 1 : 0;
      put(q('#r2'), slam(t, VO.e4 + 0.05, 1.7));
    };
  },
);

/* ---- 1:09 Until the money is back ---- */
const STEPS = [
  ['Gönderildi', 69.6],
  ['Yanıt geldi', 70.45],
  ['Para geri geldi', 71.6],
];
const RAIN = Array.from({ length: 46 }, (_, i) => ({
  x: rnd(i) * 1920,
  at: 71.95 + rnd(i + 200) * 2.4,
  v: 520 + rnd(i + 300) * 420,
  s: 44 + rnd(i + 400) * 70,
  r: (rnd(i + 500) - 0.5) * 500,
}));
scene(
  69.35,
  76.8,
  'var(--ground)',
  `
  <div class="abs d" id="w0" style="left:0;right:0;top:190px;text-align:center;font-size:98px">Paranız dönene kadar <span class="yellow">takip eder.</span></div>
  <div class="abs" style="left:330px;top:596px;width:1260px;height:14px;border-radius:7px;background:rgb(255 255 255 / .14)"><i id="prog" style="display:block;height:100%;border-radius:7px;background:var(--mint)"></i></div>
  ${STEPS.map(([label], i) => `<div class="abs step" style="left:${330 + i * 630 - 200}px;top:520px;width:400px;text-align:center"><span class="knob" style="display:grid;place-items:center;width:166px;height:166px;margin:0 auto;border-radius:50%;background:#22362f;border:8px solid #0c1a16"><svg width="86" height="86" viewBox="0 0 24 24" fill="none" stroke="#0c1a16" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path class="tick" d="m5 12.500 4.500 4.500L19 7.500"/></svg></span><p class="s" style="font-size:50px;margin-top:26px">${label}</p></div>`).join('')}
  <div class="fill" id="green" style="background:var(--mint);color:#0f3325">
    ${RAIN.map((c, i) => `<div class="coin abs" data-i="${i}" style="left:0;top:0">${OBELUS(c.s, 'rgb(15 51 37 / .2)')}</div>`).join('')}
    <div class="abs d" id="k1" style="left:110px;top:290px;font-size:262px;font-weight:900">336 TL</div><div class="abs d" id="k2" style="left:114px;top:570px;font-size:150px">geri geldi.</div>
    <div class="fill" style="perspective:2400px"><div class="window" id="win2" style="left:1110px;top:200px;width:1090px;height:681px"><img src="img/kapandi.png" alt=""></div></div></div>
  <p class="note" id="nt" style="color:rgb(15 51 37 / .75)">Örnek talep, uygulamanın gerçek ekranı.</p>`,
  ({ q, qa }) => {
    const steps = qa('.step'),
      coins = qa('.coin');
    return (t) => {
      put(q('#w0'), rise(t, 69.5, 60, 0.4));
      q('#prog').style.width = `${100 * Math.max(0.5 * io(P(t, 69.8, 0.7)), 0.5 + 0.5 * io(P(t, 70.8, 0.85)) - (t < 70.8 ? 0.5 : 0))}%`;
      steps.forEach((e, i) => {
        const at = STEPS[i][1],
          on = P(t, at, 0.15);
        put(e, pop(t, 69.4 + i * 0.08, 0.35));
        const knob = e.querySelector('.knob');
        knob.style.background = on > 0.5 ? 'var(--mint)' : '#22362f';
        knob.style.transform = `scale(${1 + 0.25 * Math.exp(-9 * Math.max(0, t - at)) * (t > at ? 1 : 0)})`;
        const tick = e.querySelector('.tick');
        draw(tick, P(t, at + 0.05, 0.2));
      });
      const f = in3(P(t, 71.78, 0.26));
      q('#green').style.clipPath = `circle(${f * 130}% at 82.800% 56%)`;
      q('#green').style.visibility = f > 0 ? 'visible' : 'hidden';
      coins.forEach((e, i) => {
        const c = RAIN[i],
          k = t - c.at;
        put(e, { x: c.x, y: -140 + k * c.v, r: k * c.r, o: k > 0 ? 1 : 0 });
      });
      put(q('#k1'), slam(t, 72.0, 2));
      put(q('#k2'), slam(t, 72.6, 1.6));
      q('#k1').style.transformOrigin = q('#k2').style.transformOrigin = '0 60%';
      const w = out5(P(t, 72.5, 0.9));
      put(q('#win2'), { x: mix(900, 0, w), ry: mix(-50, -20, w) + (t - 73) * 1.1, rx: 6, r: 1.5, s: 1.02, o: P(t, 72.5, 0.1) });
      q('#nt').style.opacity = P(t, 73.2, 0.4);
    };
  },
);

/* ---- 1:17 The alarm ---- */
const OLD_IBAN = 'TR33 0006 •••• •••• 1326',
  NEW_IBAN = 'TR71 0099 •••• •••• 8840';
scene(
  76.8,
  88.8,
  'var(--alarm)',
  `
  <div class="fill" id="dark" style="background:radial-gradient(circle at 50% 45%, #5d150d, #1a0806 75%)"></div>
  <div class="abs d" id="stop" style="left:0;right:0;top:350px;text-align:center;font-size:372px;font-weight:900;color:#fff">DURUN.</div>
  <div class="abs d" id="f1" style="left:0;right:0;top:86px;text-align:center;font-size:94px;font-weight:700;color:#fff">Ya ödeme, hiç kullanmadığınız<br>bir hesaba gidiyorsa?</div>
  <div class="card" id="pay" style="left:460px;top:350px;width:1000px;height:600px;padding:50px 60px;font-size:36px">
    <p style="color:var(--ink2)">Alıcı</p><p class="d" style="font-size:62px;font-weight:720">Örnek Süt A.Ş.</p>
    <p style="color:var(--ink2);margin-top:32px">Hesap</p><p id="iban" style="font:640 57px/1.2 'Instrument Sans Variable';font-variant-numeric:tabular-nums;margin:4px -24px 0;padding:10px 24px;border-radius:10px"></p>
    <div id="btn" style="position:relative;margin-top:44px;height:124px;border-radius:16px;background:#2c7a5b;color:#fff;display:grid;place-items:center;font-size:50px;font-weight:680">24.040,02 TL öde</div></div>
  <svg class="abs" id="cursor" style="left:0;top:0" width="96" height="96" viewBox="0 0 24 24"><path d="M5 2v17l4.600-4.200 2.900 6.700 2.800-1.200-2.900-6.600H19Z" fill="#fff" stroke="#111" stroke-width="1.300"/></svg>
  <div class="fill" id="calm" style="background:var(--ground)"></div>
  <div class="abs" id="bar" style="left:-60px;top:745px;width:2040px;height:74px;border-radius:37px;background:var(--canary)"></div>
  <div class="abs" id="b1x" style="left:890px;top:560px;width:140px;height:140px;border-radius:50%;background:var(--canary)"></div><div class="abs" id="b2x" style="left:890px;top:864px;width:140px;height:140px;border-radius:50%;background:var(--canary)"></div>
  <div class="abs d" id="f2" style="left:0;right:0;top:210px;text-align:center;font-size:140px">Obelus, siz ödemeden</div><div class="abs d yellow" id="f3" style="left:0;right:0;top:400px;text-align:center;font-size:240px;font-weight:900">önce uyarır.</div>
  <div class="abs" id="warn" style="left:310px;top:752px;width:1300px;padding:34px 44px;white-space:nowrap;border-radius:22px;background:#2a1713;border:3px solid #7c3a2c;font-size:42px;display:flex;gap:28px;align-items:center;color:#ffd9cf"><svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="#ff9a84" stroke-width="1.900" stroke-linecap="round" stroke-linejoin="round" style="flex:none"><path d="M12 3 2.500 20h19ZM12 10v4.500M12 17.300v.1"/></svg><span>Ödeme, daha önce kullanmadığınız bir hesaba gidiyor</span></div>`,
  ({ q }) =>
    (t) => {
      const s = slam(t, 76.82, 2.6),
        go = io(P(t, 77.55, 0.4));
      put(q('#stop'), { s: s.s * mix(1, 0.5, go), o: s.o * (1 - go), y: -260 * go });
      q('#dark').style.opacity = go;
      put(q('#f1'), { ...rise(t, 77.74, 60, 0.45), o: P(t, 77.74, 0.25) * (1 - P(t, 83.5, 0.15)) });
      const c = back(P(t, 77.95, 0.5));
      const quake = t > 79.6 && t < 80.5 ? Math.sin(t * 95) * 9 * (1 - P(t, 79.6, 0.9)) : 0;
      put(q('#pay'), { y: mix(900, 0, c), x: quake, o: P(t, 77.95, 0.1) });
      const x = P(t, 79.55, 0.85);
      q('#iban').textContent = [...OLD_IBAN]
        .map((ch, i) =>
          ch === ' ' || ch === '•'
            ? ch
            : x * 28 > i + 3
              ? NEW_IBAN[i]
              : x > 0
                ? 'TR0123456789X'[Math.floor(rnd(i + Math.floor(t * 30) * 7) * 13)]
                : ch,
        )
        .join('');
      q('#iban').style.background = x > 0 ? '#f6c3b5' : 'transparent';
      q('#iban').style.color = x > 0 ? 'var(--pen)' : 'inherit';
      const m = io(P(t, 80.9, 1.9));
      put(q('#cursor'), { x: mix(1750, 1120, m), y: mix(1050, 838, m) - 60 * Math.sin(m * 3.14), o: P(t, 80.8, 0.2) });
      q('#btn').style.boxShadow = t > 82.7 ? '0 0 0 10px rgb(44 122 91 / .35)' : '';
      // The sign itself stops the payment.
      const line = out5(P(t, 83.6, 0.16)),
        open = in3(P(t, 84.1, 0.3));
      put(q('#bar'), { sx: line, sy: 1, o: line > 0 ? 1 - open : 0 });
      q('#bar').style.transformOrigin = '0 50%';
      for (const [id, d] of [
        ['#b1x', -1],
        ['#b2x', 1],
      ])
        put(q(id), { ...pop(t, 83.76, 0.2), y: d * (1 - back(P(t, 83.76, 0.2))) * 300, o: t > 83.76 ? 1 - open : 0 });
      q('#calm').style.clipPath = `inset(${mix(72, 0, open)}% 0 ${mix(28, 0, open)}% 0)`;
      q('#calm').style.visibility = open > 0 ? 'visible' : 'hidden';
      for (const id of ['#cursor', '#pay']) if (open >= 1) q(id).style.visibility = 'hidden';
      put(q('#f2'), rise(t, 84.25, 60, 0.35));
      put(q('#f3'), slam(t, 84.95, 1.8));
      put(q('#warn'), rise(t, 85.8, 60, 0.4));
    },
);

/* ---- 1:29 No guessing ---- */
const XML = `<cac:InvoiceLine>\n  <cbc:ID>3</cbc:ID>\n  <cbc:InvoicedQuantity unitCode="BX">140</cbc:InvoicedQuantity>\n  <cbc:LineExtensionAmount currencyID="TRY">5166.00</cbc:LineExtensionAmount>\n  <cac:Item>\n    <cbc:Name>Günlük süt 1 l</cbc:Name>\n    <cac:SellersItemIdentification>\n      <cbc:ID>SUT-1</cbc:ID>\n    </cac:SellersItemIdentification>\n  </cac:Item>\n  <cac:Price>\n    <cbc:PriceAmount currencyID="TRY">36.90</cbc:PriceAmount>\n  </cac:Price>\n</cac:InvoiceLine>\n`;
scene(
  88.8,
  96,
  'var(--deep)',
  `
  <pre class="abs" id="xml" style="left:1010px;top:0;color:rgb(134 230 184 / .7)"></pre>
  <div class="fill" style="background:linear-gradient(90deg, var(--deep) 58%, rgb(7 15 12 / .25))"></div>
  ${[
    ['Tahmin', ' etmez.'],
    ['Yapay zekâ', ' kullanmaz.'],
    ['Faturadaki', ' veriyi okur.'],
  ]
    .map(
      ([a, b], i) =>
        `<div class="abs d say" style="left:120px;top:${200 + i * 236}px;font-size:140px"><span style="position:relative;display:inline-block"><i class="paint" style="position:absolute;inset:${i < 2 ? '56% -16px auto' : '12% -18px 2%'};height:${i < 2 ? '18px' : 'auto'};background:${i < 2 ? '#e2462f' : 'var(--canary)'};border-radius:8px;transform-origin:0 50%;z-index:${i < 2 ? 2 : 0}"></i><span class="wd" style="position:relative;z-index:1">${a}</span></span>${b}</div>`,
    )
    .join('')}
  <div class="abs" id="tag" style="left:104px;top:908px;width:1712px;height:112px;border-radius:18px;background:#13231d"></div>
  <pre class="abs" style="left:140px;top:936px;font-size:34px;color:var(--mint)"><span id="c1"></span><span id="c2" style="padding:4px 0;border-radius:6px"></span><span id="c3"></span></pre>
  <div class="abs d yellow" id="read" style="right:148px;top:916px;font-size:84px;font-weight:900;transform-origin:100% 50%">36,90 TL</div>`,
  ({ q, qa }) => {
    const code = ['<cbc:PriceAmount currencyID="TRY">', '36.90', '</cbc:PriceAmount>'];
    q('#xml').textContent = XML.repeat(6);
    const says = qa('.say'),
      paints = qa('.paint'),
      words = qa('.wd'),
      at = [VO.g1 + 0.02, VO.g1 + 1.32, VO.g1 + 3.08];
    return (t) => {
      q('#xml').style.transform = `translateY(${-(t - 88.8) * 130}px)`;
      says.forEach((e, i) => {
        put(e, rise(t, at[i], 70, 0.4));
        const k = out3(P(t, at[i] + 0.42, 0.26));
        paints[i].style.transform = `scaleX(${k})`;
        words[i].style.color = i === 2 && k > 0.6 ? 'var(--canary-ink)' : 'inherit';
      });
      put(q('#tag'), rise(t, 93.6, 60, 0.35));
      let typed = Math.round(P(t, 93.75, 0.8) * code.join('').length);
      code.forEach((part, i) => {
        q(`#c${i + 1}`).textContent = part.slice(0, Math.max(0, typed));
        typed -= part.length;
      });
      const lit = t >= 94.6;
      q('#c2').style.background = lit ? 'var(--canary)' : 'none';
      q('#c2').style.color = lit ? 'var(--canary-ink)' : 'inherit';
      put(q('#read'), pop(t, 94.8, 0.34));
    };
  },
);

/* ---- 1:36 The price, plainly ---- */
scene(
  96,
  105.6,
  '#050a08',
  `
  <div class="abs d" id="p0" style="left:0;right:0;top:430px;text-align:center;font-size:190px;font-weight:640"><span id="pa">Peki,</span> <span id="pb">ücretsiz mi?</span></div>
  <div class="fill" id="no" style="background:var(--text);color:#0c1a16"><div class="abs d" id="nn" style="left:0;right:0;top:300px;text-align:center;font-size:440px;font-weight:900">Hayır.</div></div>
  <div class="fill" id="paid" style="background:var(--ground)"><div class="abs d" id="x1" style="left:120px;top:210px;font-size:230px">Tamamen<br><span class="yellow" style="font-weight:900">ücretli.</span></div><div class="abs d" id="x2" style="left:124px;top:760px;font-size:132px;font-weight:640"><span style="position:relative">Ücretsiz<i class="strike" id="xs" style="height:14px;top:56%;background:#e2462f;left:-10px;right:-10px"></i></span> sürümü yok.</div>
    <div class="abs" id="big" style="right:120px;top:210px">${OBELUS(600, 'rgb(243 218 80 / .16)')}</div></div>`,
  ({ q }) =>
    (t) => {
      for (const [id, at] of [
        ['#pa', VO.h1],
        ['#pb', VO.h1 + 0.48],
      ]) {
        q(id).style.opacity = P(t, at, 0.18);
      }
      put(q('#p0'), { s: 1 + 0.05 * P(t, 96.7, 2.4) });
      q('#no').style.visibility = t >= 99.08 && t < 100.55 ? 'visible' : 'hidden';
      put(q('#nn'), slam(t, 99.08, 2.6, 0.13));
      if (t < 99.08) q('#nn').style.visibility = 'hidden';
      const on = t >= 100.55;
      q('#paid').style.visibility = on ? 'visible' : 'hidden';
      put(q('#x1'), on ? rise(t, 100.62, 90, 0.45) : { o: 0 });
      put(q('#x2'), on ? rise(t, VO.h3 + 2.05, 60, 0.4) : { o: 0 });
      q('#xs').style.transform = `scaleX(${on ? out3(P(t, VO.h3 + 2.55, 0.25)) : 0})`;
      put(q('#big'), on ? { r: -14 + (t - 100) * 2.4 } : { o: 0 });
    },
);
scene(
  105.6,
  112.8,
  'var(--canary)',
  `
  <div class="fill" id="rays" style="background:repeating-conic-gradient(from 0deg at 50% 56%, rgb(255 255 255 / .22) 0 7deg, transparent 7deg 20deg)"></div>
  <div class="abs" id="money" style="left:0;right:0;top:0;height:1080px;color:var(--canary-ink)"><div class="abs d" id="z1" style="left:0;right:0;top:128px;text-align:center;font-size:190px">Aylık</div><div class="abs d" id="z2" style="left:0;right:0;top:356px;text-align:center;font-size:466px;font-weight:900;letter-spacing:-.05em">100 TL</div></div>
  <div class="fill" id="compare" style="background:var(--ground)">
    <div class="abs" id="o1" style="left:380px;bottom:210px;width:420px;background:var(--canary);border-radius:18px 18px 0 0"></div><div class="abs" id="o2" style="left:1120px;bottom:210px;width:420px;background:#e2462f;border-radius:18px 18px 0 0"></div>
    <div class="abs d yellow" id="v1" style="left:290px;width:600px;text-align:center;font-size:120px;font-weight:900">100 TL</div><div class="abs d" id="v2" style="left:1030px;width:600px;text-align:center;font-size:120px;font-weight:900;color:#ff8b72"></div>
    <div class="abs" style="left:240px;right:240px;bottom:204px;height:6px;border-radius:3px;background:rgb(255 255 255 / .35)"></div>
    <div class="abs s" id="e1" style="left:290px;width:600px;bottom:92px;text-align:center;font-size:52px">Obelus, ayda</div><div class="abs s" id="e2" style="left:1030px;width:600px;bottom:92px;text-align:center;font-size:52px">Bulamadığınız hata, ayda</div>
    <p class="note" style="bottom:26px;left:48px">Baştaki örnek faturaya göre</p></div>`,
  ({ q }) =>
    (t) => {
      q('#rays').style.transform = `scale(1.6) rotate(${(t - 105.6) * 7}deg)`;
      put(q('#z1'), rise(t, 105.66, 60, 0.35));
      const pulse = 0.018 * Math.exp(-6 * (((t - 105.6) % 0.6) + 0)) * (t > 106.2 ? 1 : 0);
      const k = slam(t, 105.62, 2.6);
      put(q('#z2'), { ...k, s: k.s * (1 + pulse) });
      const w = io(P(t, 108.05, 0.4));
      q('#compare').style.clipPath = `inset(${mix(100, 0, w)}% 0 0 0)`;
      q('#compare').style.visibility = w > 0 ? 'visible' : 'hidden';
      const one = out5(P(t, 108.4, 0.5)) * 200,
        two = io(P(t, 109.0, 1.0)) * 672;
      q('#o1').style.height = `${one}px`;
      q('#o2').style.height = `${two}px`;
      q('#v1').style.bottom = `${one + 226}px`;
      q('#v2').style.bottom = `${two + 226}px`;
      q('#v2').textContent = `${Math.round((two / 672) * 336)} TL`;
      q('#v1').style.opacity = P(t, 108.4, 0.2);
      q('#v2').style.opacity = P(t, 109.0, 0.2);
      q('#e1').style.opacity = P(t, 108.35, 0.2);
      q('#e2').style.opacity = P(t, 108.45, 0.2);
    },
);

/* ---- 1:53 The end ---- */
scene(
  112.8,
  120.1,
  'radial-gradient(circle at 50% 38%, #1b382f, #0a1512 78%)',
  `
  <div class="fill" style="perspective:2400px"><div class="fill" id="paperZ" style="opacity:.2">${invoice('invZ')}</div></div>
  <div class="fill" style="background:radial-gradient(ellipse at 50% 45%, rgb(10 21 18 / .74), rgb(10 21 18 / .2) 80%)"></div>
  <div class="abs" id="lock" style="left:0;right:0;top:170px;display:flex;justify-content:center;align-items:center;gap:56px"><svg width="230" height="230" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#f3da50"/><rect x="6" y="14" width="20" height="4" rx="2" fill="#242007"/><circle cx="16" cy="8.400" r="2.900" fill="#242007"/><circle cx="16" cy="23.600" r="2.900" fill="#242007"/></svg><span class="d" style="font-size:270px;font-weight:720">Obelus</span></div>
  <div class="abs d" id="z3" style="left:0;right:0;top:536px;text-align:center;font-size:118px;font-weight:640">Ödemeden önce,</div><div class="abs d yellow" id="z4" style="left:0;right:0;top:666px;text-align:center;font-size:118px;font-weight:640">her satırı kontrol edin.</div>
  <div class="abs" id="z5" style="left:0;right:0;top:876px;text-align:center"><span class="s" style="display:inline-block;padding:24px 56px 28px;border-radius:99px;background:var(--canary);color:var(--canary-ink);font-size:56px;font-weight:700">Tamamen ücretli. Aylık 100 TL.</span></div>
  <p class="note">Şirketler ve tutarlar kurgudur. Seslendirme bilgisayarla üretilmiştir.</p>`,
  ({ q }) => {
    const v = invoiceParts(q('#invZ'));
    correct(v, { hl: 1, strike: 1, hand: 1, grow: 1, mark: {} });
    return (t) => {
      put(q('#paperZ'), { rx: 30, r: -12 + (t - 112.8) * 1.2, s: 1.22, y: 40, o: 0.17 * P(t, 112.8, 0.6) });
      put(q('#lock'), slam(t, 112.86, 1.5, 0.25));
      put(q('#z3'), rise(t, VO.i1 + 0.98, 60, 0.45));
      put(q('#z4'), rise(t, VO.i1 + 2.02, 60, 0.45));
      put(q('#z5'), pop(t, 116.95, 0.36));
    };
  },
);

/* ---- The clock ---- */
const grain = document.getElementById('grain');
{
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d'),
    d = g.createImageData(256, 256);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 255 * rnd(i * 0.731);
    d.data[i + 3] = 255;
  }
  g.putImageData(d, 0, 0);
  grain.style.backgroundImage = `url(${c.toDataURL()})`;
}
window.seek = (t) => {
  t = C(t, 0, LENGTH - 1e-4);
  for (const s of scenes) {
    const on = t >= s.from && t < s.to;
    s.el.style.display = on ? 'block' : 'none';
    if (on) {
      s.paint ??= s.setup(s);
      s.paint(t);
    }
  }
  let x = 0,
    y = 0,
    r = 0;
  HITS.forEach(([at, force], i) => {
    const d = t - at;
    if (d >= 0 && d < 0.7) {
      const a = force * Math.exp(-8.5 * d);
      x += a * Math.sin(d * 71 + i);
      y += a * Math.cos(d * 63 + i * 2);
      r += a * 0.018 * Math.sin(d * 55 + i);
    }
  });
  const push = [
    [21.6, 25.75],
    [31.3, 35.0],
    [84.2, 88.8],
    [88.8, 96],
    [100.55, 105.6],
    [112.8, 120],
  ].find(([a, b]) => t >= a && t < b);
  cam.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${r.toFixed(3)}deg) scale(${((1 + Math.max(Math.abs(x) / 950, Math.abs(y) / 530) + Math.abs(r) * 0.025) * (1 + (push ? (t - push[0]) * 0.0055 : 0))).toFixed(5)})`;
  const bright = [
    [25.75, 28.75],
    [31.2, 35.7],
    [50.6, 62.4],
    [71.9, 76.8],
    [99.08, 100.55],
    [105.6, 108.25],
  ].some(([a, b]) => t >= a && t < b);
  document.getElementById('vignette').style.opacity = bright ? 0.25 : 1;
  const f = Math.floor(t * 30);
  grain.style.transform = `translate(${(rnd(f) - 0.5) * 120}px, ${(rnd(f + 9) - 0.5) * 120}px)`;
};
window.ready = Promise.all([
  document.fonts.load("800 100px 'Besley Variable'", 'ığşİ₺'),
  document.fonts.load("italic 560 30px 'Besley Variable'", 'ığşİ₺'),
  document.fonts.load("600 30px 'Instrument Sans Variable'", 'ığşİ₺•'),
  document.fonts.load("800 100px 'Besley Variable'"),
  document.fonts.load("italic 560 30px 'Besley Variable'"),
  document.fonts.load("600 30px 'Instrument Sans Variable'"),
  ...[...document.images].map((i) => i.decode()),
]).then(() => true);
if (location.hash === '#play') {
  const start = performance.now();
  const tick = () => {
    window.seek((performance.now() - start) / 1000);
    requestAnimationFrame(tick);
  };
  window.ready.then(tick);
}
