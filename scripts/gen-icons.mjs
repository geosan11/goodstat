// Generates the goodStat brand assets (favicon, PWA icons, OG image) from the
// same geometry as src/components/BrandMark.tsx. Run: npm run icons
import sharp from 'sharp'
import { mkdirSync, writeFileSync } from 'node:fs'

const WORDMARK = 'M588 -177Q588 -154 581.0 -141.0Q574 -128 559 -118Q473 -60 433 -32L369 11Q331 218 269.5 336.5Q208 455 113 455Q62 455 30.0 423.5Q-2 392 -2 341Q-2 270 54.0 188.5Q110 107 264 -12L270 -51Q253 -24 225.5 -9.5Q198 5 171 5Q109 5 72.0 -40.0Q35 -85 35 -158Q35 -238 72.0 -309.5Q109 -381 170.5 -424.5Q232 -468 301 -468Q323 -468 330.5 -459.5Q338 -451 343 -429Q362 -433 387 -433Q412 -433 422.5 -425.5Q433 -418 433 -396Q433 -384 432 -377Q428 -346 407 -220Q403 -196 398.5 -167.5Q394 -139 389 -107Q466 -167 537 -213Q550 -221 560 -221Q573 -221 580.5 -208.5Q588 -196 588 -177ZM281 -204 313 -375Q272 -374 237.0 -343.5Q202 -313 181.0 -263.0Q160 -213 160 -157Q160 -126 172.5 -111.0Q185 -96 207 -96Q230 -96 251.0 -124.0Q272 -152 281 -204ZM241 107Q164 173 130.0 226.0Q96 279 96 319Q96 336 102.5 347.0Q109 358 124 358Q149 358 180.5 298.0Q212 238 241 107Z M1064 -261Q1064 -213 1035 -204Q975 -183 903 -180Q884 -96 828.0 -45.5Q772 5 701 5Q641 5 598.5 -24.0Q556 -53 534.0 -101.0Q512 -149 512 -205Q512 -281 541.0 -340.5Q570 -400 621.0 -433.5Q672 -467 734 -467Q810 -467 856.5 -414.5Q903 -362 911 -285Q958 -288 1023 -305Q1031 -307 1037 -307Q1050 -307 1057.0 -294.0Q1064 -281 1064 -261ZM796 -202Q765 -223 748.5 -257.0Q732 -291 732 -329Q732 -345 735 -361H730Q690 -361 663.5 -322.5Q637 -284 637 -214Q637 -159 658.5 -130.0Q680 -101 709 -101Q741 -101 764.5 -127.0Q788 -153 796 -202Z M1515 -261Q1515 -213 1486 -204Q1426 -183 1354 -180Q1335 -96 1279.0 -45.5Q1223 5 1152 5Q1092 5 1049.5 -24.0Q1007 -53 985.0 -101.0Q963 -149 963 -205Q963 -281 992.0 -340.5Q1021 -400 1072.0 -433.5Q1123 -467 1185 -467Q1261 -467 1307.5 -414.5Q1354 -362 1362 -285Q1409 -288 1474 -305Q1482 -307 1488 -307Q1501 -307 1508.0 -294.0Q1515 -281 1515 -261ZM1247 -202Q1216 -223 1199.5 -257.0Q1183 -291 1183 -329Q1183 -345 1186 -361H1181Q1141 -361 1114.5 -322.5Q1088 -284 1088 -214Q1088 -159 1109.5 -130.0Q1131 -101 1160 -101Q1192 -101 1215.5 -127.0Q1239 -153 1247 -202Z M2025 -178Q2025 -138 2006 -116Q1965 -66 1916.0 -30.5Q1867 5 1819 5Q1743 5 1703 -84Q1661 -31 1629.5 -13.0Q1598 5 1556 5Q1495 5 1455.5 -40.5Q1416 -86 1416 -159Q1416 -239 1450.0 -307.5Q1484 -376 1543.5 -419.5Q1603 -463 1677 -471Q1696 -665 1749.5 -802.5Q1803 -940 1890 -940Q1933 -940 1961.5 -901.0Q1990 -862 1990 -783Q1990 -671 1935.0 -521.0Q1880 -371 1788 -213Q1792 -155 1805.5 -130.0Q1819 -105 1840 -105Q1867 -105 1895.0 -129.0Q1923 -153 1970 -209Q1982 -223 1997 -223Q2010 -223 2017.5 -211.0Q2025 -199 2025 -178ZM1789 -370Q1901 -614 1901 -762Q1901 -800 1894.5 -821.0Q1888 -842 1879 -842Q1860 -842 1841.0 -774.5Q1822 -707 1808.5 -598.0Q1795 -489 1789 -370ZM1677 -169Q1667 -223 1667 -290Q1667 -314 1669 -368Q1614 -351 1577.5 -294.5Q1541 -238 1541 -169Q1541 -96 1591 -96Q1610 -96 1629.0 -111.5Q1648 -127 1677 -169Z M1930 -197Q1930 -252 1949.0 -281.0Q1968 -310 2005 -310Q2032 -310 2049.0 -296.0Q2066 -282 2066 -260Q2066 -240 2063 -225Q2063 -221 2061.5 -211.0Q2060 -201 2060 -190Q2060 -145 2105.5 -123.0Q2151 -101 2233 -101Q2318 -101 2366.0 -131.5Q2414 -162 2414 -217Q2414 -251 2392.0 -275.5Q2370 -300 2337.0 -316.5Q2304 -333 2244 -357Q2167 -387 2118.5 -414.0Q2070 -441 2035.5 -487.5Q2001 -534 2001 -603Q2001 -675 2039.5 -731.0Q2078 -787 2150.5 -818.0Q2223 -849 2321 -849Q2394 -849 2455.0 -827.5Q2516 -806 2552.5 -762.0Q2589 -718 2589 -654Q2589 -591 2570.0 -559.0Q2551 -527 2514 -527Q2488 -527 2470.5 -543.0Q2453 -559 2453 -581Q2453 -600 2456 -616Q2459 -646 2459 -654Q2459 -696 2418.0 -718.0Q2377 -740 2316 -740Q2230 -740 2184.5 -708.5Q2139 -677 2139 -620Q2139 -582 2162.5 -555.0Q2186 -528 2221.0 -510.0Q2256 -492 2319 -467Q2395 -436 2441.0 -411.0Q2487 -386 2519.5 -343.0Q2552 -300 2552 -237Q2552 -119 2462.5 -55.5Q2373 8 2223 8Q2090 8 2010.0 -42.5Q1930 -93 1930 -197Z M3111 -178Q3111 -138 3092 -116Q3049 -63 2998.0 -29.0Q2947 5 2881 5Q2677 5 2677 -282Q2677 -326 2680 -371H2641Q2611 -371 2600.5 -382.0Q2590 -393 2590 -417Q2590 -473 2635 -473H2692Q2709 -583 2744.0 -674.0Q2779 -765 2828.5 -819.0Q2878 -873 2935 -873Q2977 -873 3001.0 -836.0Q3025 -799 3025 -743Q3025 -588 2895 -473H3007Q3023 -473 3030.0 -466.0Q3037 -459 3037 -440Q3037 -371 2924 -371H2802Q2800 -321 2800 -293Q2800 -189 2824.5 -147.0Q2849 -105 2902 -105Q2945 -105 2978.0 -131.0Q3011 -157 3056 -209Q3068 -223 3083 -223Q3096 -223 3103.5 -211.0Q3111 -199 3111 -178ZM2812 -488Q2871 -539 2900.5 -602.5Q2930 -666 2930 -718Q2930 -777 2908 -777Q2893 -777 2874.5 -739.5Q2856 -702 2839.5 -635.5Q2823 -569 2812 -488Z M3017 -158Q3017 -238 3054.0 -309.5Q3091 -381 3152.5 -424.5Q3214 -468 3283 -468Q3305 -468 3312.5 -459.5Q3320 -451 3325 -429Q3346 -433 3369 -433Q3418 -433 3418 -398Q3418 -377 3403 -298Q3380 -183 3380 -138Q3380 -123 3387.5 -114.0Q3395 -105 3407 -105Q3426 -105 3453.0 -129.5Q3480 -154 3526 -209Q3538 -223 3553 -223Q3566 -223 3573.5 -211.0Q3581 -199 3581 -178Q3581 -138 3562 -116Q3521 -65 3475.0 -30.0Q3429 5 3386 5Q3353 5 3325.5 -17.5Q3298 -40 3284 -79Q3232 5 3153 5Q3091 5 3054.0 -40.0Q3017 -85 3017 -158ZM3260 -191 3297 -375Q3255 -374 3219.5 -343.5Q3184 -313 3163.0 -263.0Q3142 -213 3142 -157Q3142 -126 3154.5 -111.0Q3167 -96 3189 -96Q3211 -96 3231.0 -122.0Q3251 -148 3260 -191Z M3974 -178Q3974 -138 3955 -116Q3912 -63 3861.0 -29.0Q3810 5 3744 5Q3540 5 3540 -282Q3540 -326 3543 -371H3504Q3474 -371 3463.5 -382.0Q3453 -393 3453 -417Q3453 -473 3498 -473H3555Q3572 -583 3607.0 -674.0Q3642 -765 3691.5 -819.0Q3741 -873 3798 -873Q3840 -873 3864.0 -836.0Q3888 -799 3888 -743Q3888 -588 3758 -473H3870Q3886 -473 3893.0 -466.0Q3900 -459 3900 -440Q3900 -371 3787 -371H3665Q3663 -321 3663 -293Q3663 -189 3687.5 -147.0Q3712 -105 3765 -105Q3808 -105 3841.0 -131.0Q3874 -157 3919 -209Q3931 -223 3946 -223Q3959 -223 3966.5 -211.0Q3974 -199 3974 -178ZM3675 -488Q3734 -539 3763.5 -602.5Q3793 -666 3793 -718Q3793 -777 3771 -777Q3756 -777 3737.5 -739.5Q3719 -702 3702.5 -635.5Q3686 -569 3675 -488Z'
const WM = { x: -2, y: -940, w: 3976, h: 1395 }

// Mark artwork lives in a 128x128 box: ball centre (60,60) r52, plus at upper right.
const MARK_BOX = { x: 8, y: 6, w: 114, h: 106 }

function markShapes(color, bg, id) {
  return `
  <mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
    <rect width="128" height="128" fill="#fff"/>
    <g stroke="#000" stroke-width="3.2" fill="none">
      <path d="M60 8V112"/><path d="M8 60H112"/>
      <path d="M24 24.7C44 40 44 80 24 95.3"/><path d="M96 24.7C76 40 76 80 96 95.3"/>
    </g>
    <g fill="#000">
      <rect x="33" y="66" width="11" height="20" rx="1.5"/>
      <rect x="48.5" y="57" width="11" height="29" rx="1.5"/>
      <rect x="64" y="47" width="11" height="39" rx="1.5"/>
      <rect x="79.5" y="37" width="11" height="49" rx="1.5"/>
    </g>
  </mask>
  <circle cx="60" cy="60" r="52" fill="${color}" mask="url(#${id})"/>
  <path d="M111 6v22M100 17h22" stroke="${color}" stroke-width="6" stroke-linecap="round"/>`
}

function wordmark(color, x, y, height) {
  const s = height / WM.h
  return `<path d="${WORDMARK}" fill="${color}" transform="translate(${x - WM.x * s} ${y - WM.y * s}) scale(${s})"/>`
}

/** Square app icon: mark centred on a solid tile. `coverage` = share of the tile width the artwork spans. */
function iconSvg({ size = 512, bg, fg, coverage, radius = 0 }) {
  const art = size * coverage
  const s = art / MARK_BOX.w
  const tx = (size - art) / 2 - MARK_BOX.x * s
  const ty = (size - MARK_BOX.h * s) / 2 - MARK_BOX.y * s
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  <rect width="${size}" height="${size}" rx="${radius}" fill="${bg}"/>
  <g transform="translate(${tx} ${ty}) scale(${s})">${markShapes(fg, bg, 'm')}</g>
</svg>`
}

/** Favicon: transparent-cornered tile; adapts to dark browser chrome via prefers-color-scheme. */
function faviconSvg() {
  const size = 64
  const art = size * 0.8
  const s = art / MARK_BOX.w
  const tx = (size - art) / 2 - MARK_BOX.x * s
  const ty = (size - MARK_BOX.h * s) / 2 - MARK_BOX.y * s
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <style>
    .tile { fill: #ffffff; }
    .ink { color: #0a0a0a; }
    @media (prefers-color-scheme: dark) { .tile { fill: #0a0a0a; } .ink { color: #fafafa; } }
  </style>
  <rect class="tile" width="64" height="64" rx="14"/>
  <g class="ink" transform="translate(${tx} ${ty}) scale(${s})">${markShapes('currentColor', '', 'm')}</g>
</svg>
`
}

function ogSvg() {
  const W = 1200, H = 630
  const markSize = 300
  const s = markSize / 128
  const wmH = 120
  const wmW = WM.w * (wmH / WM.h)
  const top = 62
  const wmY = top + markSize + 18
  const tagY = 560
  const tagline = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="80"><text x="${W / 2}" y="52" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="40" font-weight="500" fill="#3f3f46" letter-spacing="0.5">Offline-first pickup basketball stats</text></svg>`,
  )
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <rect x="20" y="20" width="${W - 40}" height="${H - 40}" rx="28" fill="none" stroke="#0a0a0a" stroke-width="4"/>
  <g transform="translate(${(W - markSize) / 2} ${top}) scale(${s})">${markShapes('#0a0a0a', '#ffffff', 'm')}</g>
  ${wordmark('#0a0a0a', (W - wmW) / 2, wmY, wmH)}
  <rect x="${W / 2 - 60}" y="${tagY - 44}" width="120" height="4" rx="2" fill="#0a0a0a"/>
</svg>`
  return { svg, tagline, tagTop: tagY - 30 }
}

/** Minimal ICO container holding PNG images. */
function ico(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4)
  const dir = Buffer.alloc(16 * pngs.length)
  let offset = 6 + dir.length
  pngs.forEach(({ size, buf }, i) => {
    const o = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, o); dir.writeUInt8(size >= 256 ? 0 : size, o + 1)
    dir.writeUInt8(0, o + 2); dir.writeUInt8(0, o + 3)
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(buf.length, o + 8); dir.writeUInt32LE(offset, o + 12)
    offset += buf.length
  })
  return Buffer.concat([header, dir, ...pngs.map((p) => p.buf)])
}

const png = (svg, size) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer()

mkdirSync('public/icons', { recursive: true })

// Light tile + black mark, matching the official logo.
const tile = iconSvg({ bg: '#ffffff', fg: '#0a0a0a', coverage: 0.76 })
const maskable = iconSvg({ bg: '#ffffff', fg: '#0a0a0a', coverage: 0.56 }) // artwork inside the 80% safe circle

writeFileSync('public/favicon.svg', faviconSvg())
const lightFav = iconSvg({ bg: '#ffffff', fg: '#0a0a0a', coverage: 0.84, radius: 112 })
const f16 = await png(lightFav, 16), f32 = await png(lightFav, 32), f48 = await png(lightFav, 48)
writeFileSync('public/favicon-32x32.png', f32)
writeFileSync('public/favicon.ico', ico([{ size: 16, buf: f16 }, { size: 32, buf: f32 }, { size: 48, buf: f48 }]))

await sharp(await png(tile, 180)).png().toFile('public/apple-touch-icon.png')
await sharp(await png(tile, 192)).png().toFile('public/pwa-192x192.png')
await sharp(await png(tile, 512)).png().toFile('public/pwa-512x512.png')
await sharp(await png(maskable, 512)).png().toFile('public/pwa-maskable-512x512.png')
// Keep the original icon paths in sync for anything still referencing them.
await sharp(await png(tile, 192)).png().toFile('public/icons/icon-192.png')
await sharp(await png(tile, 512)).png().toFile('public/icons/icon-512.png')
await sharp(await png(maskable, 512)).png().toFile('public/icons/maskable-512.png')

const og = ogSvg()
const tag = await sharp(og.tagline).png().toBuffer()
await sharp(Buffer.from(og.svg)).composite([{ input: tag, left: 0, top: og.tagTop }]).png().toFile('public/og-image.png')
console.log('brand assets written')
