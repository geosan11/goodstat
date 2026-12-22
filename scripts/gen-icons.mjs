// Generates the PWA icons from an inline SVG. Run: npm run icons
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'

const svg = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${pad ? 0 : 96}" fill="#0a0a0a"/>
  <g transform="translate(256 256) scale(${pad ? 0.72 : 0.86}) translate(-256 -256)">
    <circle cx="256" cy="256" r="170" fill="none" stroke="#fafafa" stroke-width="22"/>
    <path d="M86 256h340M256 86v340" stroke="#fafafa" stroke-width="18"/>
    <path d="M136 136c60 60 60 180 0 240M376 136c-60 60-60 180 0 240" fill="none" stroke="#fafafa" stroke-width="18"/>
  </g>
  <g fill="#fafafa">
    <rect x="150" y="392" width="44" height="40" rx="6" opacity="0"/>
  </g>
</svg>`

mkdirSync('public/icons', { recursive: true })
writeFileSync('public/favicon.svg', svg(false))
await sharp(Buffer.from(svg(false))).resize(192, 192).png().toFile('public/icons/icon-192.png')
await sharp(Buffer.from(svg(false))).resize(512, 512).png().toFile('public/icons/icon-512.png')
await sharp(Buffer.from(svg(true))).resize(512, 512).png().toFile('public/icons/maskable-512.png')
await sharp(Buffer.from(svg(false))).resize(180, 180).png().toFile('public/apple-touch-icon.png')
console.log('icons written')
