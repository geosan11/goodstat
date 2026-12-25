// Pre-seeded Lagos basketball courts directory (37 verified courts from OpenStreetMap
// and public web listings). Bundled with the app so every player can find and follow
// their court offline, before anyone has logged a game there.

export type CourtAccess = "public" | "private" | "unknown"

export interface LagosCourt {
  slug: string
  name: string
  area: string
  lga: string
  state: string
  address: string
  /** Verified coordinates; null when the court has no verified pin yet. */
  lat: number | null
  lng: number | null
  indoor: boolean
  access: CourtAccess
}

export const LAGOS_COURTS: readonly LagosCourt[] = [
  { slug: "rowe-park-sports-centre-yaba", name: "Rowe Park Sports Centre, Yaba", area: "Yaba", lga: "Lagos Mainland", state: "Lagos", address: "206 Herbert Macaulay Way, Yaba, Lagos", lat: 6.496938, lng: 3.381016, indoor: false, access: "public" },
  { slug: "national-stadium-basketball-court-surulere", name: "National Stadium Basketball Court, Surulere", area: "Surulere", lga: "Surulere", state: "Lagos", address: "National Stadium Complex, Western Avenue, Surulere, Lagos", lat: 6.497238, lng: 3.365005, indoor: false, access: "public" },
  { slug: "national-stadium-indoor-sports-hall-surulere", name: "National Stadium Indoor Sports Hall, Surulere", area: "Surulere", lga: "Surulere", state: "Lagos", address: "National Stadium Complex, Surulere, Lagos", lat: 6.497143, lng: 3.364988, indoor: true, access: "public" },
  { slug: "ilupeju-dodan-warriors-basketball-court", name: "Dodan Warriors Basketball Court, Ilupeju", area: "Ilupeju", lga: "Mushin", state: "Lagos", address: "28/32 Ilupeju Industrial Avenue, Ilupeju, Lagos", lat: 6.545945, lng: 3.358319, indoor: false, access: "public" },
  { slug: "campos-basketball-court-lagos-island", name: "Campos Basketball Court, Lagos Island", area: "Lagos Island", lga: "Lagos Island", state: "Lagos", address: "15 Igbosere Road, Campos Memorial Mini Stadium, Lagos Island, Lagos", lat: 6.451611, lng: 3.394963, indoor: false, access: "public" },
  { slug: "luth-basketball-court-idi-araba", name: "LUTH Basketball Court, Idi-Araba", area: "Idi-Araba", lga: "Mushin", state: "Lagos", address: "Lagos University Teaching Hospital, Idi-Araba, Lagos", lat: 6.517704, lng: 3.354596, indoor: false, access: "public" },
  { slug: "ymca-basketball-court-ikoyi", name: "YMCA Basketball Court, Ikoyi", area: "Ikoyi", lga: "Eti-Osa", state: "Lagos", address: "Awolowo Road, Ikoyi, Lagos", lat: null, lng: null, indoor: false, access: "public" },
  { slug: "dolphins-indoor-basketball-court-ikeja", name: "Dolphins Indoor Basketball Court, Ikeja", area: "Ikeja", lga: "Ikeja", state: "Lagos", address: "1 Olu Aboderin Street, Idi Mangoro, Ikeja, Lagos", lat: 6.603986, lng: 3.327903, indoor: true, access: "unknown" },
  { slug: "leisure-sports-park-basketball-lekki", name: "Leisure Sports Park Basketball Court, Lekki", area: "Lekki", lga: "Eti-Osa", state: "Lagos", address: "39 Kusenla Road, Ikate, Lekki, Lagos", lat: 6.446237, lng: 3.490979, indoor: false, access: "private" },
  { slug: "laspark-basketball-court-ikorodu", name: "LASPARK Basketball Court, Ikorodu", area: "Ikorodu", lga: "Ikorodu", state: "Lagos", address: "Ikorodu Recreational Park, Ikorodu, Lagos", lat: 6.604083, lng: 3.484737, indoor: false, access: "public" },
  { slug: "unilag-sports-centre-basketball-court-akoka", name: "UNILAG Sports Centre Basketball Court, Akoka", area: "Akoka", lga: "Shomolu", state: "Lagos", address: "University Road, University of Lagos, Akoka, Lagos", lat: 6.51597, lng: 3.388427, indoor: false, access: "public" },
  { slug: "lasu-basketball-court-ojo", name: "LASU Basketball Court, Ojo", area: "Ojo", lga: "Ojo", state: "Lagos", address: "Lagos State University, Iyana Iba Road, Ojo, Lagos", lat: 6.469373, lng: 3.203252, indoor: false, access: "public" },
  { slug: "isl-basketball-court-unilag", name: "International School Lagos Basketball Court, Akoka", area: "Akoka", lga: "Lagos Mainland", state: "Lagos", address: "19 University Road, International School Lagos, University of Lagos, Akoka, Lagos", lat: 6.512071, lng: 3.391138, indoor: false, access: "private" },
  { slug: "iba-wolves-basketball-court-iba", name: "IBA Wolves Basketball Court, Iba", area: "Iba", lga: "Ojo", state: "Lagos", address: "Iba Housing Estate, Zone A car park 2, Ipaye Road, Ojo, Lagos", lat: 6.492702, lng: 3.197492, indoor: false, access: "public" },
  { slug: "nestle-basketball-court-ikorodu", name: "Nestle Basketball Court, Ikorodu", area: "Ikorodu", lga: "Ikorodu", state: "Lagos", address: "Ikorodu Road, Ologode, Ikorodu, Lagos", lat: 6.618623, lng: 3.467892, indoor: false, access: "unknown" },
  { slug: "abesan-mini-stadium-basketball-court-ipaja", name: "Abesan Mini Stadium Basketball Court, Ipaja", area: "Ipaja", lga: "Alimosho", state: "Lagos", address: "3rd Avenue Road, Abesan Estate, Ipaja, Lagos", lat: 6.610187, lng: 3.269297, indoor: false, access: "public" },
  { slug: "iponri-estate-basketball-court-surulere", name: "Iponri Estate Basketball Court, Surulere", area: "Surulere", lga: "Surulere", state: "Lagos", address: "Iponri Estate, Iponri Road, Surulere, Lagos", lat: 6.485972, lng: 3.361266, indoor: false, access: "public" },
  { slug: "basketball-court-1004-estate-victoria-island", name: "1004 Estate Basketball Court, Victoria Island", area: "Victoria Island", lga: "Eti-Osa", state: "Lagos", address: "1004 Federal Housing Complex Road, Victoria Island, Lagos", lat: 6.440147, lng: 3.433777, indoor: false, access: "private" },
  { slug: "osborne-basketball-court-ikoyi", name: "Osborne Basketball Court, Ikoyi", area: "Ikoyi", lga: "Eti-Osa", state: "Lagos", address: "Osborne Road, Dolphin Estate, Ikoyi, Lagos", lat: 6.464011, lng: 3.420223, indoor: false, access: "unknown" },
  { slug: "eko-hotels-basketball-court-victoria-island", name: "Eko Hotels Basketball Court, Victoria Island", area: "Victoria Island", lga: "Eti-Osa", state: "Lagos", address: "Plot 1415 Adetokunbo Ademola Street, Victoria Island, Lagos", lat: 6.427074, lng: 3.430286, indoor: false, access: "private" },
  { slug: "police-college-basketball-court-ikeja", name: "Police College Basketball Court, Ikeja", area: "Ikeja GRA", lga: "Ikeja", state: "Lagos", address: "Police College Ikeja, Ikeja GRA, Lagos", lat: 6.58991, lng: 3.348579, indoor: false, access: "private" },
  { slug: "ndubuisi-park-basketball-court-oregun", name: "Ndubuisi Park Basketball Court, Oregun", area: "Oregun", lga: "Ikeja", state: "Lagos", address: "Mobolaji Johnson Avenue, Oregun, Ikeja, Lagos", lat: 6.613942, lng: 3.365384, indoor: false, access: "public" },
  { slug: "upbeat-recreation-centre-basketball-lekki", name: "Upbeat Recreation Centre Basketball Court, Lekki", area: "Lekki Phase 1", lga: "Eti-Osa", state: "Lagos", address: "11 Admiralty Road, Lekki Phase 1, Lagos", lat: null, lng: null, indoor: false, access: "private" },
  { slug: "flygerian-basketball-academy-court-shasha", name: "Flygerian Basketball Academy Court, Shasha", area: "Shasha", lga: "Alimosho", state: "Lagos", address: "Rafiu Jafojo Park, Ajako Bus Stop, Shasha, Lagos", lat: 6.58563, lng: 3.305075, indoor: false, access: "unknown" },
  { slug: "kings-basketball-academy-shasha", name: "Kings Basketball Academy, Shasha", area: "Shasha", lga: "Alimosho", state: "Lagos", address: "Shasha, Alimosho, Lagos", lat: 6.585535, lng: 3.305483, indoor: false, access: "unknown" },
  { slug: "estate-basketball-court-ogba", name: "Estate Basketball Court, Ogba", area: "Ogba", lga: "Ifako-Ijaiye", state: "Lagos", address: "Ogba Road, Ogba, Lagos", lat: 6.632137, lng: 3.32938, indoor: false, access: "unknown" },
  { slug: "crushers-basketball-academy-iju", name: "Crushers Basketball Academy, Iju", area: "Iju", lga: "Ifako-Ijaiye", state: "Lagos", address: "7 Iju Ishaga Road, Ifako Mini Stadium, Iju, Lagos", lat: 6.642768, lng: 3.325231, indoor: false, access: "unknown" },
  { slug: "smart-eagles-basketball-academy-ifako-ijaiye", name: "Smart Eagles Basketball Academy, Ifako-Ijaiye", area: "Ifako-Ijaiye", lga: "Ifako-Ijaiye", state: "Lagos", address: "Ifako-Ijaiye Mini Stadium, beside General Hospital, off Iju Road, Lagos", lat: 6.650002, lng: 3.323312, indoor: false, access: "public" },
  { slug: "beavers-basketball-academy-ojo", name: "Beavers Basketball Academy, Ilogbo", area: "Ilogbo", lga: "Ojo", state: "Lagos", address: "Ilogbo Road, Ilogbo Elegba, Ajangbadi, Ojo, Lagos", lat: 6.464675, lng: 3.158128, indoor: false, access: "unknown" },
  { slug: "kings-college-lagos-basketball-court", name: "King's College Lagos Basketball Court", area: "Lagos Island", lga: "Lagos Island", state: "Lagos", address: "King's College, Lagos Island, Lagos", lat: null, lng: null, indoor: false, access: "private" },
  { slug: "festac-park-23-basketball-court", name: "Festac Park 23 Basketball Court, Festac", area: "Festac", lga: "Amuwo-Odofin", state: "Lagos", address: "23 Road, Festac Town, Lagos", lat: null, lng: null, indoor: false, access: "public" },
  { slug: "nsl-court-onitana-street", name: "NSL Court, Onitana Street", area: "Surulere", lga: "Surulere", state: "Lagos", address: "Onitana Street, Iganmu, Surulere, Lagos", lat: null, lng: null, indoor: false, access: "public" },
  { slug: "eko-akete-basketball-court", name: "Eko-Akete Basketball Court", area: "Eko Akete", lga: "Ibeju-Lekki", state: "Lagos", address: "149 Eko-Akete Road, Eko Akete, Lagos", lat: null, lng: null, indoor: false, access: "public" },
  { slug: "victoria-garden-city-recreational-park-basketball-court", name: "Victoria Garden City Recreational Park Basketball Court, Ajah", area: "Ajah", lga: "Eti-Osa", state: "Lagos", address: "Road 2, Victoria Garden City, Ajah, Lagos", lat: 6.46564, lng: 3.551, indoor: false, access: "public" },
  { slug: "ogudu-gra-recreation-centre-basketball-court", name: "Ogudu GRA Recreation Centre Basketball Court", area: "Ogudu", lga: "Kosofe", state: "Lagos", address: "Jemibewon Street, Ogudu GRA Estate, Ogudu, Lagos", lat: 6.578338, lng: 3.384065, indoor: false, access: "private" },
  { slug: "ijede-mini-stadium-basketball-court-ikorodu", name: "Ijede Mini Stadium Basketball Court, Ikorodu", area: "Ijede", lga: "Ikorodu", state: "Lagos", address: "Oke-Oyinbo Street, Ijede, Ikorodu, Lagos", lat: 6.561252, lng: 3.599089, indoor: false, access: "public" },
  { slug: "chevron-recreation-complex-basketball-court", name: "Chevron Recreation Complex Basketball Court, Lekki", area: "Chevron", lga: "Eti-Osa", state: "Lagos", address: "Black Kite Avenue, Chevron Nigeria Corporate Housing and Recreation Complex, Lekki, Lagos", lat: 6.44437, lng: 3.533227, indoor: false, access: "private" },
]

/** Case-insensitive, whitespace-insensitive match key (same rule as court follow ids). */
export function courtMatchKey(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase()
}

/** Find a pre-seeded court by its exact name (case-insensitive). */
export function findLagosCourtByName(name: string | null | undefined): LagosCourt | null {
  const key = courtMatchKey(name)
  if (!key) return null
  return LAGOS_COURTS.find((c) => courtMatchKey(c.name) === key) ?? null
}

export function findLagosCourtBySlug(slug: string | null | undefined): LagosCourt | null {
  return LAGOS_COURTS.find((c) => c.slug === slug) ?? null
}

/** Instant, case-insensitive search across name, area, LGA and address. Every word must match. */
export function searchLagosCourts(query: string, courts: readonly LagosCourt[] = LAGOS_COURTS): LagosCourt[] {
  const words = courtMatchKey(query).split(" ").filter(Boolean)
  if (words.length === 0) return [...courts]
  return courts.filter((c) => {
    const hay = courtMatchKey([c.name, c.area, c.lga, c.address].join(" "))
    return words.every((w) => hay.includes(w))
  })
}

/** Distinct areas, alphabetical, for the directory area filter. */
export function lagosCourtAreas(courts: readonly LagosCourt[] = LAGOS_COURTS): string[] {
  return [...new Set(courts.map((c) => c.area))].sort((a, b) => a.localeCompare(b))
}

export function hasVerifiedPin(c: Pick<LagosCourt, "lat" | "lng">): boolean {
  return typeof c.lat === "number" && typeof c.lng === "number"
}
