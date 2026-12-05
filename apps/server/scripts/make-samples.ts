// Generates sample EPUB/CBZ files for local testing: `pnpm --filter @quire/server samples /tmp/samples`
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';

const out = path.resolve(process.argv[2] ?? 'samples');
fs.mkdirSync(out, { recursive: true });

const para = [
  'Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.',
  'It is a way I have of driving off the spleen and regulating the circulation. Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; then, I account it high time to get to sea as soon as I can.',
  'This is my substitute for pistol and ball. With a philosophical flourish Cato throws himself upon his sword; I quietly take to the ship. There is nothing surprising in this.',
];

async function cover(title: string, bg: string, fg: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="${bg}"/><text x="50" y="200" font-family="serif" font-size="72" font-weight="bold" fill="${fg}">${title}</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
}

async function epub(file: string, o: { title: string; author: string; lang: string; chapters: string[][]; cover?: [string, string] }) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const items = o.chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = o.chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('');
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:${o.title}</dc:identifier><dc:title>${o.title}</dc:title><dc:creator>${o.author}</dc:creator><dc:language>${o.lang}</dc:language>${o.cover ? '<meta name="cover" content="cover"/>' : ''}</metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${items}${o.cover ? '<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>' : ''}</manifest><spine>${spine}</spine></package>`);
  zip.file('OEBPS/nav.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${o.chapters.map((c, i) => `<li><a href="c${i}.xhtml">${c[0]}</a></li>`).join('')}</ol></nav></body></html>`);
  o.chapters.forEach((c, i) => zip.file(`OEBPS/c${i}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml" lang="${o.lang}"><head><title>${c[0]}</title></head><body><h2>${c[0]}</h2>${c.slice(1).map((p) => `<p>${p}</p>`).join('')}</body></html>`));
  if (o.cover) zip.file('OEBPS/cover.jpg', await cover(o.title, ...o.cover));
  fs.writeFileSync(path.join(out, file), await zip.generateAsync({ type: 'nodebuffer' }));
}

const long = (n: number) => Array.from({ length: n }, (_, i) => para[i % para.length]!);
await epub('moby-dick.epub', { title: 'Moby-Dick', author: 'Herman Melville', lang: 'en', cover: ['#1E3A5F', '#F3EBDD'], chapters: [['Chapter 1. Loomings.', ...long(30)], ['Chapter 2. The Carpet-Bag.', ...long(30)], ['Chapter 3. The Spouter-Inn.', ...long(30)]] });
await epub('maj.epub', { title: 'Máj', author: 'Karel Hynek Mácha', lang: 'cs', chapters: [['Zpěv první', 'Byl pozdní večer – první máj – večerní máj – byl lásky čas. Hrdliččin zval ku lásce hlas, kde borový zaváněl háj.', 'O lásce šeptal tichý mech; květoucí strom lhal lásky žel, svou lásku slavík růži pěl, růžinu jevil vonný vzdech.']] });

const comic = new JSZip();
for (let i = 1; i <= 6; i++) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="${i % 2 ? '#F2A93B' : '#FFF7E6'}"/><rect x="40" y="40" width="720" height="540" fill="none" stroke="#15161A" stroke-width="8"/><rect x="40" y="620" width="340" height="540" fill="none" stroke="#15161A" stroke-width="8"/><rect x="420" y="620" width="340" height="540" fill="none" stroke="#15161A" stroke-width="8"/><text x="80" y="140" font-size="64" font-family="sans-serif" fill="#15161A">Page ${i}</text></svg>`;
  comic.file(`page${String(i).padStart(3, '0')}.jpg`, await sharp(Buffer.from(svg)).jpeg().toBuffer());
}
comic.file('ComicInfo.xml', '<?xml version="1.0"?><ComicInfo><Series>Little Nemo</Series><Number>1</Number><Year>1905</Year><Writer>Winsor McCay</Writer><LanguageISO>en</LanguageISO><Summary>Nemo dreams of Slumberland.</Summary></ComicInfo>');
fs.writeFileSync(path.join(out, 'little-nemo-001.cbz'), await comic.generateAsync({ type: 'nodebuffer' }));
console.log(`Samples written to ${out}`);
