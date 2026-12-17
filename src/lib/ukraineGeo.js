// Спрощені межі України та областей (джерело: OpenStreetMap через Nominatim, © OpenStreetMap contributors).
// Формат src/data/ukraineGeo.json: ключ → масив кілець; кільце — рядок дельт "x0 y0 dx dy ...",
// де координати — це lng/lat × 100 (точність ~1 км, достатньо для огляду та підрахунку ТТ).
import raw from "../data/ukraineGeo.json";

function decodeRing(str) {
  const a = str.split(" ").map(Number);
  const ring = [];
  let x = 0, y = 0;
  for (let i = 0; i < a.length; i += 2) {
    x += a[i];
    y += a[i + 1];
    ring.push([y / 100, x / 100]); // [lat, lng] для Leaflet
  }
  return ring;
}

function ringArea(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += ring[j][1] * ring[i][0] - ring[i][1] * ring[j][0];
  }
  return s / 2;
}

function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][1] * ring[i][0] - ring[i][1] * ring[j][0];
    a += f;
    cx += (ring[j][1] + ring[i][1]) * f;
    cy += (ring[j][0] + ring[i][0]) * f;
  }
  if (!a) return ring[0];
  return [cy / (3 * a), cx / (3 * a)];
}

function pointInRing(lat, lng, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i];
    const [yj, xj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Ручні позиції підписів там, де центроїд незручний (Київська оточує Київ)
const LABEL_POS = {
  "Київська": [49.85, 30.15],
  "Одеська": [46.75, 30.2],
};

const CITY_KEYS = ["Київ", "Севастополь"];

export const UKRAINE_OUTLINE = raw.UA.map(decodeRing);

export const REGIONS = Object.entries(raw)
  .filter(([k]) => k !== "UA")
  .map(([key, rings]) => {
    const decoded = rings.map(decodeRing);
    const main = decoded.reduce((best, r) => (Math.abs(ringArea(r)) > Math.abs(ringArea(best)) ? r : best), decoded[0]);
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    decoded.forEach(r => r.forEach(([la, ln]) => {
      if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
      if (ln < minLng) minLng = ln; if (ln > maxLng) maxLng = ln;
    }));
    const isCity = CITY_KEYS.includes(key);
    const name = isCity ? `м. ${key}` : key === "Крим" ? "АР Крим" : `${key} обл.`;
    return {
      key,
      name,
      isCity,
      rings: decoded,
      bounds: [[minLat, minLng], [maxLat, maxLng]],
      label: LABEL_POS[key] || ringCentroid(main),
    };
  })
  // Міста перевіряємо першими, щоб точки Києва не потрапили в Київську область
  .sort((a, b) => Number(b.isCity) - Number(a.isCity));

// Визначає регіон для координат; якщо точка трохи поза спрощеними межами
// (узбережжя, кордон) — бере регіон з найближчою вершиною межі в радіусі ~0.3°.
export function findRegion(lat, lng) {
  if (lat == null || lng == null) return null;
  for (const r of REGIONS) {
    const [[a, b], [c, d]] = r.bounds;
    if (lat < a || lat > c || lng < b || lng > d) continue;
    if (r.rings.some(ring => pointInRing(lat, lng, ring))) return r.key;
  }
  let best = null, bestD = 0.09;
  for (const r of REGIONS) {
    if (r.isCity) continue;
    for (const ring of r.rings) {
      for (const [la, ln] of ring) {
        const dl = la - lat, dn = (ln - lng) * 0.66;
        const d = dl * dl + dn * dn;
        if (d < bestD) { bestD = d; best = r.key; }
      }
    }
  }
  return best;
}
