/** Desenha os ícones do site em public/. Rode `node pwa/icons.mjs` só quando o desenho mudar. */
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';

// O mesmo desenho do app Android (ic_launcher_foreground.xml).
const CARD = 'M41,31h26a4,4 0,0 1,4 4v38a4,4 0,0 1,-4 4h-26a4,4 0,0 1,-4 -4v-38a4,4 0,0 1,4 -4z';
const SPADE =
  'M12,2C9.5,6 4,8.6 4,13.2A4.1,4.1 0,0 0,11.2 16C11,18.5 10.2,20.2 8.5,22H15.5C13.8,20.2 13,18.5 12.8,16A4.1,4.1 0,0 0,20 13.2C20,8.6 14.5,6 12,2Z';

/** `size` é quanto do desenho aparece em volta do centro; `radius`, o canto do fundo. */
function draw(size, radius) {
  const edge = 54 - size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${edge} ${edge} ${size} ${size}">
  <rect x="${edge}" y="${edge}" width="${size}" height="${size}" rx="${radius}" fill="#12313d"/>
  <path transform="translate(-6) rotate(-12 54 54)" fill="#f2b544" d="${CARD}"/>
  <g transform="translate(4) rotate(8 54 54)">
    <path fill="#fdfdfb" d="${CARD}"/>
    <path transform="translate(42 42)" fill="#0f0f0f" d="${SPADE}"/>
  </g>
</svg>
`;
}

const file = (name) => new URL(`../public/${name}`, import.meta.url);
const png = async (name, svg, pixels) =>
  writeFileSync(file(name), await sharp(Buffer.from(svg), { density: 600 }).resize(pixels).png().toBuffer());

const rounded = draw(68, 14);
// O sistema recorta estes: o fundo vai até a borda, e as cartas ficam na área que nunca é cortada.
const full = draw(88, 0);
writeFileSync(file('icon.svg'), rounded);
await png('icon-192.png', rounded, 192);
await png('icon-512.png', rounded, 512);
await png('icon-maskable-512.png', full, 512);
await png('apple-touch-icon.png', draw(76, 0), 180);
