// Genera sitio/public/social.png, la imagen que se ve al compartir el enlace
// de la pagina de descargas.
//
// Facebook, X y LinkedIn no admiten un SVG en og:image, que es lo que habia: el
// enlace salia sin imagen. Esta es la de 1200x630 que piden todos, hecha con el
// icono (build/icon.svg, la fuente de verdad) y el nombre, sin texto que
// traducir, asi que sirve igual para los cuatro idiomas.
//
// El PNG se versiona: el sitio no depende de que esto se ejecute. Se vuelve a
// generar solo si cambia el icono, con `npm run social`. El nombre se pinta con
// la fuente sin serifa del sistema, asi que regenerarlo en otro sistema puede
// cambiar la tipografia.

import { readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const icon = resolve(root, 'build/icon.svg')
const target = resolve(root, 'sitio/public/social.png')

const WIDTH = 1200
const HEIGHT = 630
const ICON = 300

// Los colores del propio icono: el fondo oscuro, los paneles claros y las dos
// barras, ambar (linea cambiada) y verde azulada (solo en un lado).
const background = `
<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#0e171b" />
  <text x="560" y="355" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="150"
        font-weight="700" fill="#f1f4f5">Cotejo</text>
  <rect x="566" y="398" width="150" height="18" rx="9" fill="#c9922a" />
  <rect x="732" y="398" width="96" height="18" rx="9" fill="#3f8f86" />
</svg>`

const iconPng = await sharp(await readFile(icon), { density: 384 })
  .resize(ICON, ICON)
  .png()
  .toBuffer()

const png = await sharp(Buffer.from(background))
  .composite([{ input: iconPng, left: 190, top: Math.round((HEIGHT - ICON) / 2) }])
  .png({ compressionLevel: 9 })
  .toBuffer()

await writeFile(target, png)

console.log(`imagen generada: sitio/public/social.png (${WIDTH}x${HEIGHT}, ${(png.length / 1024).toFixed(1)} kB)`)
