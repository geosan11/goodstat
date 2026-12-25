-- 0014: Pre-seeded Lagos basketball courts directory.
-- Creates public.courts (read-only for signed-in users, no anon access) and seeds the
-- 37 verified Lagos courts by unique slug. Idempotent: safe to re-apply; existing rows
-- are left untouched (ON CONFLICT (slug) DO NOTHING).

create table if not exists public.courts (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  area text not null,
  lga text not null,
  state text not null default 'Lagos',
  address text,
  lat double precision,
  lng double precision,
  indoor boolean not null default false,
  access text not null default 'unknown' check (access in ('public', 'private', 'unknown')),
  created_at timestamptz not null default now(),
  constraint courts_lat_check check (lat is null or (lat >= -90 and lat <= 90)),
  constraint courts_lng_check check (lng is null or (lng >= -180 and lng <= 180))
);

create index if not exists courts_area_idx on public.courts (area);

alter table public.courts enable row level security;

revoke all on public.courts from public, anon;
grant select on public.courts to authenticated;
grant all on public.courts to service_role;

drop policy if exists courts_select_authenticated on public.courts;
create policy courts_select_authenticated on public.courts
  for select to authenticated
  using (true);

insert into public.courts (slug, name, area, lga, state, address, lat, lng, indoor, access) values
  ('rowe-park-sports-centre-yaba', 'Rowe Park Sports Centre, Yaba', 'Yaba', 'Lagos Mainland', 'Lagos', '206 Herbert Macaulay Way, Yaba, Lagos', 6.496938, 3.381016, false, 'public'),
  ('national-stadium-basketball-court-surulere', 'National Stadium Basketball Court, Surulere', 'Surulere', 'Surulere', 'Lagos', 'National Stadium Complex, Western Avenue, Surulere, Lagos', 6.497238, 3.365005, false, 'public'),
  ('national-stadium-indoor-sports-hall-surulere', 'National Stadium Indoor Sports Hall, Surulere', 'Surulere', 'Surulere', 'Lagos', 'National Stadium Complex, Surulere, Lagos', 6.497143, 3.364988, true, 'public'),
  ('ilupeju-dodan-warriors-basketball-court', 'Dodan Warriors Basketball Court, Ilupeju', 'Ilupeju', 'Mushin', 'Lagos', '28/32 Ilupeju Industrial Avenue, Ilupeju, Lagos', 6.545945, 3.358319, false, 'public'),
  ('campos-basketball-court-lagos-island', 'Campos Basketball Court, Lagos Island', 'Lagos Island', 'Lagos Island', 'Lagos', '15 Igbosere Road, Campos Memorial Mini Stadium, Lagos Island, Lagos', 6.451611, 3.394963, false, 'public'),
  ('luth-basketball-court-idi-araba', 'LUTH Basketball Court, Idi-Araba', 'Idi-Araba', 'Mushin', 'Lagos', 'Lagos University Teaching Hospital, Idi-Araba, Lagos', 6.517704, 3.354596, false, 'public'),
  ('ymca-basketball-court-ikoyi', 'YMCA Basketball Court, Ikoyi', 'Ikoyi', 'Eti-Osa', 'Lagos', 'Awolowo Road, Ikoyi, Lagos', null, null, false, 'public'),
  ('dolphins-indoor-basketball-court-ikeja', 'Dolphins Indoor Basketball Court, Ikeja', 'Ikeja', 'Ikeja', 'Lagos', '1 Olu Aboderin Street, Idi Mangoro, Ikeja, Lagos', 6.603986, 3.327903, true, 'unknown'),
  ('leisure-sports-park-basketball-lekki', 'Leisure Sports Park Basketball Court, Lekki', 'Lekki', 'Eti-Osa', 'Lagos', '39 Kusenla Road, Ikate, Lekki, Lagos', 6.446237, 3.490979, false, 'private'),
  ('laspark-basketball-court-ikorodu', 'LASPARK Basketball Court, Ikorodu', 'Ikorodu', 'Ikorodu', 'Lagos', 'Ikorodu Recreational Park, Ikorodu, Lagos', 6.604083, 3.484737, false, 'public'),
  ('unilag-sports-centre-basketball-court-akoka', 'UNILAG Sports Centre Basketball Court, Akoka', 'Akoka', 'Shomolu', 'Lagos', 'University Road, University of Lagos, Akoka, Lagos', 6.51597, 3.388427, false, 'public'),
  ('lasu-basketball-court-ojo', 'LASU Basketball Court, Ojo', 'Ojo', 'Ojo', 'Lagos', 'Lagos State University, Iyana Iba Road, Ojo, Lagos', 6.469373, 3.203252, false, 'public'),
  ('isl-basketball-court-unilag', 'International School Lagos Basketball Court, Akoka', 'Akoka', 'Lagos Mainland', 'Lagos', '19 University Road, International School Lagos, University of Lagos, Akoka, Lagos', 6.512071, 3.391138, false, 'private'),
  ('iba-wolves-basketball-court-iba', 'IBA Wolves Basketball Court, Iba', 'Iba', 'Ojo', 'Lagos', 'Iba Housing Estate, Zone A car park 2, Ipaye Road, Ojo, Lagos', 6.492702, 3.197492, false, 'public'),
  ('nestle-basketball-court-ikorodu', 'Nestle Basketball Court, Ikorodu', 'Ikorodu', 'Ikorodu', 'Lagos', 'Ikorodu Road, Ologode, Ikorodu, Lagos', 6.618623, 3.467892, false, 'unknown'),
  ('abesan-mini-stadium-basketball-court-ipaja', 'Abesan Mini Stadium Basketball Court, Ipaja', 'Ipaja', 'Alimosho', 'Lagos', '3rd Avenue Road, Abesan Estate, Ipaja, Lagos', 6.610187, 3.269297, false, 'public'),
  ('iponri-estate-basketball-court-surulere', 'Iponri Estate Basketball Court, Surulere', 'Surulere', 'Surulere', 'Lagos', 'Iponri Estate, Iponri Road, Surulere, Lagos', 6.485972, 3.361266, false, 'public'),
  ('basketball-court-1004-estate-victoria-island', '1004 Estate Basketball Court, Victoria Island', 'Victoria Island', 'Eti-Osa', 'Lagos', '1004 Federal Housing Complex Road, Victoria Island, Lagos', 6.440147, 3.433777, false, 'private'),
  ('osborne-basketball-court-ikoyi', 'Osborne Basketball Court, Ikoyi', 'Ikoyi', 'Eti-Osa', 'Lagos', 'Osborne Road, Dolphin Estate, Ikoyi, Lagos', 6.464011, 3.420223, false, 'unknown'),
  ('eko-hotels-basketball-court-victoria-island', 'Eko Hotels Basketball Court, Victoria Island', 'Victoria Island', 'Eti-Osa', 'Lagos', 'Plot 1415 Adetokunbo Ademola Street, Victoria Island, Lagos', 6.427074, 3.430286, false, 'private'),
  ('police-college-basketball-court-ikeja', 'Police College Basketball Court, Ikeja', 'Ikeja GRA', 'Ikeja', 'Lagos', 'Police College Ikeja, Ikeja GRA, Lagos', 6.58991, 3.348579, false, 'private'),
  ('ndubuisi-park-basketball-court-oregun', 'Ndubuisi Park Basketball Court, Oregun', 'Oregun', 'Ikeja', 'Lagos', 'Mobolaji Johnson Avenue, Oregun, Ikeja, Lagos', 6.613942, 3.365384, false, 'public'),
  ('upbeat-recreation-centre-basketball-lekki', 'Upbeat Recreation Centre Basketball Court, Lekki', 'Lekki Phase 1', 'Eti-Osa', 'Lagos', '11 Admiralty Road, Lekki Phase 1, Lagos', null, null, false, 'private'),
  ('flygerian-basketball-academy-court-shasha', 'Flygerian Basketball Academy Court, Shasha', 'Shasha', 'Alimosho', 'Lagos', 'Rafiu Jafojo Park, Ajako Bus Stop, Shasha, Lagos', 6.58563, 3.305075, false, 'unknown'),
  ('kings-basketball-academy-shasha', 'Kings Basketball Academy, Shasha', 'Shasha', 'Alimosho', 'Lagos', 'Shasha, Alimosho, Lagos', 6.585535, 3.305483, false, 'unknown'),
  ('estate-basketball-court-ogba', 'Estate Basketball Court, Ogba', 'Ogba', 'Ifako-Ijaiye', 'Lagos', 'Ogba Road, Ogba, Lagos', 6.632137, 3.32938, false, 'unknown'),
  ('crushers-basketball-academy-iju', 'Crushers Basketball Academy, Iju', 'Iju', 'Ifako-Ijaiye', 'Lagos', '7 Iju Ishaga Road, Ifako Mini Stadium, Iju, Lagos', 6.642768, 3.325231, false, 'unknown'),
  ('smart-eagles-basketball-academy-ifako-ijaiye', 'Smart Eagles Basketball Academy, Ifako-Ijaiye', 'Ifako-Ijaiye', 'Ifako-Ijaiye', 'Lagos', 'Ifako-Ijaiye Mini Stadium, beside General Hospital, off Iju Road, Lagos', 6.650002, 3.323312, false, 'public'),
  ('beavers-basketball-academy-ojo', 'Beavers Basketball Academy, Ilogbo', 'Ilogbo', 'Ojo', 'Lagos', 'Ilogbo Road, Ilogbo Elegba, Ajangbadi, Ojo, Lagos', 6.464675, 3.158128, false, 'unknown'),
  ('kings-college-lagos-basketball-court', 'King''s College Lagos Basketball Court', 'Lagos Island', 'Lagos Island', 'Lagos', 'King''s College, Lagos Island, Lagos', null, null, false, 'private'),
  ('festac-park-23-basketball-court', 'Festac Park 23 Basketball Court, Festac', 'Festac', 'Amuwo-Odofin', 'Lagos', '23 Road, Festac Town, Lagos', null, null, false, 'public'),
  ('nsl-court-onitana-street', 'NSL Court, Onitana Street', 'Surulere', 'Surulere', 'Lagos', 'Onitana Street, Iganmu, Surulere, Lagos', null, null, false, 'public'),
  ('eko-akete-basketball-court', 'Eko-Akete Basketball Court', 'Eko Akete', 'Ibeju-Lekki', 'Lagos', '149 Eko-Akete Road, Eko Akete, Lagos', null, null, false, 'public'),
  ('victoria-garden-city-recreational-park-basketball-court', 'Victoria Garden City Recreational Park Basketball Court, Ajah', 'Ajah', 'Eti-Osa', 'Lagos', 'Road 2, Victoria Garden City, Ajah, Lagos', 6.46564, 3.551, false, 'public'),
  ('ogudu-gra-recreation-centre-basketball-court', 'Ogudu GRA Recreation Centre Basketball Court', 'Ogudu', 'Kosofe', 'Lagos', 'Jemibewon Street, Ogudu GRA Estate, Ogudu, Lagos', 6.578338, 3.384065, false, 'private'),
  ('ijede-mini-stadium-basketball-court-ikorodu', 'Ijede Mini Stadium Basketball Court, Ikorodu', 'Ijede', 'Ikorodu', 'Lagos', 'Oke-Oyinbo Street, Ijede, Ikorodu, Lagos', 6.561252, 3.599089, false, 'public'),
  ('chevron-recreation-complex-basketball-court', 'Chevron Recreation Complex Basketball Court, Lekki', 'Chevron', 'Eti-Osa', 'Lagos', 'Black Kite Avenue, Chevron Nigeria Corporate Housing and Recreation Complex, Lekki, Lagos', 6.44437, 3.533227, false, 'private')
on conflict (slug) do nothing;
