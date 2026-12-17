import React, { useEffect, useState, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { MapContainer, TileLayer, Marker, Popup, Polygon, Tooltip, Pane, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { fetchMapData } from "../api/map";
import { Map as MapIcon, Loader2, Filter, Layers } from "lucide-react";
import { useSidebar } from "../context/SidebarContext";
import { MapFilters } from "../components/map/MapFilters";
import { UKRAINE_OUTLINE, REGIONS, findRegion } from "../lib/ukraineGeo";

// Fix for default marker icons in Leaflet with Webpack/Vite
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const UKRAINE_BOUNDS = [
  [44.0, 21.8], // South-West
  [52.6, 40.5]  // North-East
];

const PAGE_BG = "#0b1220";

// Маска: весь світ мінус Україна — ховає підкладку за межами країни
const WORLD_RING = [[85, -180], [85, 180], [-85, 180], [-85, -180]];
const MASK_POSITIONS = [WORLD_RING, ...UKRAINE_OUTLINE];

// Шкала заливки областей за кількістю працюючих ТТ
const CHORO_STEPS = [
  { min: 50, color: "#3C3489", label: "50+" },
  { min: 30, color: "#534AB7", label: "30–49" },
  { min: 20, color: "#7F77DD", label: "20–29" },
  { min: 12, color: "#AFA9EC", label: "12–19" },
  { min: 5, color: "#CECBF6", label: "5–11" },
  { min: 1, color: "#EEEDFE", label: "1–4" },
];
// Міста малюємо поверх областей, щоб Київ не ховався під Київською
const REGIONS_DRAW_ORDER = [...REGIONS].sort((a, b) => Number(a.isCity) - Number(b.isCity));
const choroColor = (n) => (CHORO_STEPS.find(s => n >= s.min) || {}).color || null;

// Ручна кластеризація: сітка у пікселях проєкції для поточного зуму
const CLUSTER_CELL_PX = 56;
const CLUSTER_MAX_ZOOM = 12; // з цього зуму — показуємо всі точки окремо

function MapWatcher({ onZoom, mapRef }) {
  const map = useMapEvents({
    zoomend: () => onZoom(map.getZoom()),
  });
  useEffect(() => {
    mapRef.current = map;
    onZoom(map.getZoom());
  }, [map]);
  return null;
}

// Варіанти підкладки (без ключів API). CARTO — © OpenStreetMap contributors © CARTO
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CARTO_ATTR = `${OSM_ATTR} &copy; <a href="https://carto.com/attributions">CARTO</a>`;
// eslint-disable-next-line no-undef
const CARTO_KEY = typeof __CARTO_KEY__ !== "undefined" ? __CARTO_KEY__ : "";
const cartoUrl = (style) => `https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_KEY)}`;
const BASEMAPS = {
  ...(CARTO_KEY ? {
    positron: { label: "Світла", url: cartoUrl("light_all"), attribution: CARTO_ATTR },
    voyager: { label: "Кольорова", url: cartoUrl("voyager"), attribution: CARTO_ATTR },
    dark: { label: "Темна", url: cartoUrl("dark_all"), attribution: CARTO_ATTR },
  } : {}),
  osm: { label: "OSM", url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attribution: OSM_ATTR, subdomains: "abc", className: "ua-tiles-muted" },
};
const DEFAULT_BASEMAP = CARTO_KEY ? "positron" : "osm";
const BASEMAP_STORAGE_KEY = "map.basemap";

const MAP_CSS = `
.ua-map.leaflet-container { background: ${PAGE_BG}; }
.ua-map .ua-tiles-muted { filter: grayscale(0.55) saturate(0.8) brightness(0.97) contrast(0.95); }
.ua-cluster { border-radius: 9999px; background: rgba(79,70,229,.92); color: #fff; font-weight: 700; display: flex; align-items: center; justify-content: center; border: 3px solid rgba(255,255,255,.9); box-shadow: 0 0 0 5px rgba(79,70,229,.25), 0 2px 6px rgba(0,0,0,.35); font-size: 12px; position: relative; }
`;

// Predefined colors for different TT types
const TYPE_COLORS = [
  "#3b82f6", // blue-500
  "#ef4444", // red-500
  "#10b981", // emerald-500
  "#f59e0b", // amber-500
  "#8b5cf6", // violet-500
  "#ec4899", // pink-500
  "#06b6d4", // cyan-500
  "#84cc16", // lime-500
];

const SHAPES = [
  "circle",
  "square",
  "triangle",
  "diamond",
  "star",
  "hexagon"
];

export function MapPage() {
  const { isCollapsed, setIsCollapsed, filterContainer } = useSidebar();
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [typeStyles, setTypeStyles] = useState({});
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [mode, setMode] = useState("points"); // points | regions
  const [zoom, setZoom] = useState(6);
  const mapRef = useRef(null);
  const [basemap, setBasemap] = useState(() => {
    try {
      const v = localStorage.getItem(BASEMAP_STORAGE_KEY);
      return v && BASEMAPS[v] ? v : DEFAULT_BASEMAP;
    } catch { return DEFAULT_BASEMAP; }
  });
  const chooseBasemap = (id) => {
    setBasemap(id);
    try { localStorage.setItem(BASEMAP_STORAGE_KEY, id); } catch { /* ignore */ }
  };
  // SVG-рендерери з запасом у розмір екрана: маска не «відстає» при перетягуванні та зумі
  const regionRenderer = useMemo(() => L.svg({ padding: 1 }), []);
  const maskRenderer = useMemo(() => L.svg({ padding: 1, pane: "ua-mask" }), []);
  const [filters, setFilters] = useState({
    search: "",
    org: "all",
    point: "all",
    type: "all",
    manager: "all",
    price: "all",
    brand: "all",
    presence: "all"
  });

  useEffect(() => {
    async function load() {
      const mapData = await fetchMapData();
      setData(mapData);

      // Assign colors and shapes to unique types
      const uniqueTypes = [...new Set(mapData.map(d => d.typeName))].sort();
      const styles = {};
      uniqueTypes.forEach((type, index) => {
        styles[type] = {
          color: TYPE_COLORS[index % TYPE_COLORS.length],
          shape: SHAPES[index % SHAPES.length]
        };
      });
      setTypeStyles(styles);

      setLoading(false);
    }
    load();
  }, []);

  const filteredData = useMemo(() => {
    return data.filter(tt => {
      const searchMatch = !filters.search || 
        tt.name.toLowerCase().includes(filters.search.toLowerCase()) || 
        tt.address.toLowerCase().includes(filters.search.toLowerCase());
      
      const orgMatch = filters.org === "all" || tt.orgName === filters.org;
      const pointMatch = filters.point === "all" || tt.name === filters.point;
      const typeMatch = filters.type === "all" || tt.typeName === filters.type;
      const managerMatch = filters.manager === "all" || tt.lastVisitManager === filters.manager;
      const priceMatch = filters.price === "all" || tt.lastVisitPrice === filters.price;
      const brandMatch = filters.brand === "all" || (tt.brands && tt.brands.includes(filters.brand));
      
      let presenceMatch = true;
      if (filters.presence === "highfoam") {
        presenceMatch = tt.isCooperating === true;
      } else if (filters.presence === "competitors") {
        presenceMatch = tt.isCooperating === false;
      }

      return searchMatch && orgMatch && pointMatch && typeMatch && managerMatch && priceMatch && brandMatch && presenceMatch;
    });
  }, [data, filters]);

  const groupedData = useMemo(() => {
    const groups = {};
    filteredData.forEach(tt => {
      const key = `${tt.lat},${tt.lng}`;
      if (!groups[key]) {
        groups[key] = [];
      }
      groups[key].push(tt);
    });
    return Object.values(groups);
  }, [filteredData]);

  // Кластери адресних груп для поточного зуму
  const clusters = useMemo(() => {
    if (zoom > CLUSTER_MAX_ZOOM) return groupedData.map(g => ({ groups: [g] }));
    const cells = {};
    groupedData.forEach(g => {
      const pt = L.CRS.EPSG3857.latLngToPoint(L.latLng(g[0].lat, g[0].lng), zoom);
      const key = `${Math.floor(pt.x / CLUSTER_CELL_PX)}:${Math.floor(pt.y / CLUSTER_CELL_PX)}`;
      (cells[key] = cells[key] || []).push(g);
    });
    return Object.values(cells).map(groups => ({ groups }));
  }, [groupedData, zoom]);

  // Регіон кожної ТТ (рахуємо один раз на завантажені дані)
  const regionById = useMemo(() => {
    const m = new Map();
    data.forEach(tt => m.set(tt.id, findRegion(tt.lat, tt.lng)));
    return m;
  }, [data]);

  // Кількість працюючих ТТ по областях з урахуванням поточних фільтрів
  const regionCounts = useMemo(() => {
    const c = {};
    filteredData.forEach(tt => {
      if (tt.isClosed) return;
      const r = regionById.get(tt.id);
      if (r) c[r] = (c[r] || 0) + 1;
    });
    return c;
  }, [filteredData, regionById]);

  // Extract unique values for filter dropdowns
  const filterOptions = useMemo(() => {
    const orgs = new Set();
    const points = new Set();
    const types = new Set();
    const managers = new Set();
    const prices = new Set();
    const brandCounts = {};

    data.forEach(tt => {
      if (tt.orgName) orgs.add(tt.orgName);
      if (tt.name) points.add(tt.name);
      if (tt.typeName) types.add(tt.typeName);
      if (tt.lastVisitManager) managers.add(tt.lastVisitManager);
      if (tt.lastVisitPrice) prices.add(tt.lastVisitPrice);
      
      if (tt.brands && tt.brands.length > 0) {
        tt.brands.forEach(b => {
          brandCounts[b] = (brandCounts[b] || 0) + 1;
        });
      }
    });

    const sortedBrands = Object.entries(brandCounts)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    return {
      orgs: Array.from(orgs).sort(),
      points: Array.from(points).sort(),
      types: Array.from(types).sort(),
      managers: Array.from(managers).sort(),
      prices: Array.from(prices).sort(),
      brands: sortedBrands
    };
  }, [data]);

  const getShapeSvg = (shape, color) => {
    const props = `fill="${color}" stroke="white" stroke-width="2"`;
    switch (shape) {
      case "circle":
        return `<circle cx="12" cy="12" r="10" ${props} />`;
      case "square":
        return `<rect x="3" y="3" width="18" height="18" rx="2" ${props} />`;
      case "triangle":
        return `<polygon points="12,2 22,20 2,20" stroke-linejoin="round" ${props} />`;
      case "diamond":
        return `<polygon points="12,2 22,12 12,22 2,12" stroke-linejoin="round" ${props} />`;
      case "star":
        return `<polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" stroke-linejoin="round" ${props} />`;
      case "hexagon":
        return `<polygon points="12,2 20.66,7 20.66,17 12,22 3.34,17 3.34,7" stroke-linejoin="round" ${props} />`;
      default:
        return `<circle cx="12" cy="12" r="10" ${props} />`;
    }
  };

  // Позначка «Зачинена ТТ»: білий прямокутник у червоному колі
  const closedBadgeSvg = (size = 14) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${size}" height="${size}"><circle cx="8" cy="8" r="7.25" fill="#dc2626" stroke="white" stroke-width="1.5"/><rect x="3.5" y="6.5" width="9" height="3" rx="0.6" fill="white"/></svg>`;

  const createCustomIcon = (style, count = 1, isCompetitor = false, isClosed = false) => {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">
        ${getShapeSvg(style.shape, style.color)}
      </svg>
    `;
    
    let badgeHtml = '';
    if (count > 1) {
      badgeHtml = `
        <div style="position: absolute; top: -8px; right: -8px; background: #ef4444; color: white; border-radius: 12px; padding: 0 5px; font-size: 11px; font-weight: bold; border: 2px solid white; min-width: 20px; text-align: center; box-shadow: 0 2px 4px rgba(0,0,0,0.3); z-index: 10;">
          ${count}
        </div>
      `;
    }

    let competitorHtml = '';
    if (isCompetitor) {
      competitorHtml = `
        <div style="position: absolute; bottom: -4px; right: -4px; background: white; color: #ef4444; border-radius: 50%; width: 14px; height: 14px; display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 900; box-shadow: 0 1px 2px rgba(0,0,0,0.3); z-index: 11;">
          !
        </div>
      `;
    }

    let closedHtml = '';
    if (isClosed) {
      closedHtml = `
        <div style="position: absolute; bottom: -5px; left: -5px; width: 15px; height: 15px; line-height: 0; z-index: 12;" title="Зачинена торгова точка">
          ${closedBadgeSvg(15)}
        </div>
      `;
    }

    return L.divIcon({
      className: "custom-leaflet-icon",
      html: `<div style="position: relative; width: 24px; height: 24px; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.4));">
               ${svg}
               ${badgeHtml}
               ${competitorHtml}
               ${closedHtml}
             </div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      popupAnchor: [0, -12],
    });
  };

  const renderGroupPopup = (group) => {
    const firstTt = group[0];
    const count = group.length;
    return (
          <Popup className="custom-popup" maxWidth={320} minWidth={280}>
            <div className="p-1 max-h-[350px] overflow-y-auto custom-scrollbar pr-2">
              {count > 1 && (
                <div className="mb-3 pb-2 border-b border-gray-200 sticky top-0 bg-white z-10">
                  <h3 className="font-bold text-base text-indigo-600">
                    Точок за цією адресою: {count}
                  </h3>
                  <p className="text-xs text-gray-500">{firstTt.address}</p>
                </div>
              )}
              
              <div className="space-y-4">
                {group.map((tt, i) => (
                  <div key={tt.id} className={i > 0 ? "pt-4 border-t border-gray-100" : ""}>
                    <h3 className="font-bold text-base mb-1">{tt.name}</h3>
                    {tt.isClosed && (
                      <div className="inline-flex items-center gap-1.5 mb-2 px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                        <span className="inline-flex" dangerouslySetInnerHTML={{ __html: closedBadgeSvg(12) }} />
                        Зачинена (за останнім візитом)
                      </div>
                    )}
                    {count === 1 && <p className="text-sm text-gray-600 mb-2">{tt.address}</p>}
                    
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between gap-4">
                        <span className="text-gray-500">Організація:</span>
                        <span className="font-medium text-right">{tt.orgName}</span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-gray-500">Тип ТТ:</span>
                        <span className="font-medium text-right">{tt.typeName}</span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-gray-500">Прайс:</span>
                        <span className="font-medium text-right">{tt.lastVisitPrice}</span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-gray-500">Всього візитів:</span>
                        <span className="font-medium text-right">{tt.visitCount}</span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-gray-500">Останній візит:</span>
                        <span className="font-medium text-right">{tt.lastVisitDate || "Немає"}</span>
                      </div>
                      {tt.lastVisitManager && (
                        <div className="flex justify-between gap-4">
                          <span className="text-gray-500">Менеджер:</span>
                          <span className="font-medium text-right">{tt.lastVisitManager}</span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Popup>
    );
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
      </div>
    );
  }

  const filtersContent = (
    <MapFilters 
      filters={filters} 
      setFilters={setFilters} 
      orgs={filterOptions.orgs}
      points={filterOptions.points}
      types={filterOptions.types}
      managers={filterOptions.managers}
      prices={filterOptions.prices}
      brands={filterOptions.brands}
    />
  );

  const collapsedFiltersContent = (
    <div className="flex flex-col items-center gap-4 py-4">
      <button 
        onClick={() => setIsCollapsed(false)}
        className="p-3 rounded-xl bg-indigo-600/10 text-indigo-400 hover:bg-indigo-600 hover:text-white transition-all"
        title="Відкрити фільтри"
      >
        <Filter className="h-5 w-5" />
      </button>
    </div>
  );

  return (
    <div className="flex-1 flex flex-col h-full bg-[#0b1220] relative">
      <style>{MAP_CSS}</style>
      {/* Portal filters to Sidebar if available */}
      {filterContainer && createPortal(
        isCollapsed ? collapsedFiltersContent : filtersContent,
        filterContainer
      )}

      <div className="p-6 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#0b1220] z-10">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-indigo-500/20 flex items-center justify-center shrink-0">
            <MapIcon className="h-5 w-5 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">Карта покриття</h1>
            <p className="text-sm text-muted-foreground">Відображення торгових точок на карті України</p>
          </div>
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-4">
          <div className="text-sm text-muted-foreground">
            Знайдено точок: <span className="font-bold text-white">{filteredData.length}</span>
          </div>
          {!filterContainer && (
            <button
              onClick={() => setShowMobileFilters(!showMobileFilters)}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                showMobileFilters 
                  ? "bg-indigo-600 text-white" 
                  : "bg-white/5 text-white hover:bg-white/10"
              }`}
            >
              <Filter className="h-4 w-4" />
              Фільтри
            </button>
          )}
        </div>
      </div>

      {!filterContainer && showMobileFilters && (
        <div className="bg-[#0b1220] border-b border-white/10 p-6 z-10 max-h-[50vh] overflow-y-auto">
          {filtersContent}
        </div>
      )}

      <div className="flex-1 relative">
        <MapContainer 
          center={[48.3794, 31.1656]}
          zoom={6}
          bounds={UKRAINE_BOUNDS} 
          maxBounds={UKRAINE_BOUNDS}
          maxBoundsViscosity={1.0}
          minZoom={5}
          className="ua-map absolute inset-0 z-0"
          style={{ height: "100%", width: "100%", background: PAGE_BG }}
        >
          <MapWatcher onZoom={setZoom} mapRef={mapRef} />
          <TileLayer
            key={basemap}
            className={BASEMAPS[basemap].className || ""}
            attribution={BASEMAPS[basemap].attribution}
            url={BASEMAPS[basemap].url}
            {...(BASEMAPS[basemap].subdomains ? { subdomains: BASEMAPS[basemap].subdomains } : {})}
          />

          {/* Заливка / межі областей */}
          {REGIONS_DRAW_ORDER.map(r => {
            const n = regionCounts[r.key] || 0;
            const fill = mode === "regions" ? choroColor(n) : null;
            return (
              <Polygon
                key={`${mode}-${r.key}`}
                positions={r.rings}
                interactive={mode === "regions"}
                pathOptions={{
                  renderer: regionRenderer,
                  color: mode === "regions" ? "#ffffff" : "#6366f1",
                  weight: mode === "regions" ? 1.2 : (r.isCity ? 0.8 : 1),
                  opacity: mode === "regions" ? 0.95 : 0.55,
                  fillColor: fill || "#94a3b8",
                  fillOpacity: mode === "regions" ? (fill ? 0.82 : 0.12) : 0,
                }}
                eventHandlers={mode === "regions" ? {
                  mouseover: (e) => e.target.setStyle({ weight: 2.5, color: "#312e81" }),
                  mouseout: (e) => e.target.setStyle({ weight: 1.2, color: "#ffffff" }),
                  click: () => {
                    mapRef.current?.fitBounds(r.bounds, { padding: [24, 24] });
                    setMode("points");
                  },
                } : undefined}
              >
                {mode === "regions" && (
                  <Tooltip sticky direction="top">
                    <div className="text-sm">
                      <div className="font-bold">{r.name}</div>
                      <div>Працюючих ТТ: <span className="font-semibold">{n}</span></div>
                      <div className="text-xs text-gray-500">Клік — перейти до точок</div>
                    </div>
                  </Tooltip>
                )}
              </Polygon>
            );
          })}

          {/* Підписи кількості в режимі «Області» */}
          {mode === "regions" && REGIONS.filter(r => !r.isCity && regionCounts[r.key]).map(r => (
            <Marker
              key={`lbl-${r.key}`}
              position={r.label}
              interactive={false}
              icon={L.divIcon({
                className: "",
                html: `<div style="transform: translate(-50%, -50%); font-weight: 800; font-size: 13px; color: ${(regionCounts[r.key] || 0) >= 20 ? "#fff" : "#1e1b4b"}; text-shadow: ${(regionCounts[r.key] || 0) >= 20 ? "0 0 3px rgba(0,0,0,.5)" : "0 0 3px #fff, 0 0 3px #fff"}; white-space: nowrap;">${regionCounts[r.key]}</div>`,
                iconSize: [0, 0],
              })}
            />
          ))}
          {mode === "regions" && regionCounts["Київ"] > 0 && (
            <Marker
              position={[50.45, 30.52]}
              interactive={false}
              icon={L.divIcon({
                className: "",
                html: `<div style="transform: translate(-50%, -50%); background: #312e81; color: #fff; border: 2px solid #fff; border-radius: 9999px; padding: 1px 7px; font-weight: 800; font-size: 12px; white-space: nowrap; box-shadow: 0 1px 4px rgba(0,0,0,.35);">Київ ${regionCounts["Київ"]}</div>`,
                iconSize: [0, 0],
              })}
            />
          )}

          {/* Маска поза межами України + контур країни (окрема панель над областями, під маркерами) */}
          <Pane name="ua-mask" style={{ zIndex: 450 }}>
          <Polygon
            positions={MASK_POSITIONS}
            interactive={false}
            pathOptions={{ renderer: maskRenderer, stroke: false, fillColor: PAGE_BG, fillOpacity: 1 }}
          />
          <Polygon
            positions={UKRAINE_OUTLINE}
            interactive={false}
            pathOptions={{ renderer: maskRenderer, color: "#818cf8", weight: 2, opacity: 0.9, fill: false }}
          />
          </Pane>

          {mode === "points" && clusters.map((cluster) => {
            if (cluster.groups.length === 1) {
              const group = cluster.groups[0];
              const firstTt = group[0];
              const style = typeStyles[firstTt.typeName] || { color: "#94a3b8", shape: "circle" };
              const count = group.length;
              // Конкурент — якщо жодна ТТ за адресою не співпрацює
              const isCompetitor = group.every(tt => tt.isCooperating === false);
              // Зачинена — якщо всі ТТ за цією адресою зачинені (останній візит is_working = false)
              const isClosed = group.every(tt => tt.isClosed);
              return (
                <Marker
                  key={`g-${firstTt.lat},${firstTt.lng}`}
                  position={[firstTt.lat, firstTt.lng]}
                  icon={createCustomIcon(style, count, isCompetitor, isClosed)}
                >
                  {renderGroupPopup(group)}
                </Marker>
              );
            }
            const tts = cluster.groups.flat();
            const lat = tts.reduce((s, t) => s + t.lat, 0) / tts.length;
            const lng = tts.reduce((s, t) => s + t.lng, 0) / tts.length;
            const hasClosed = tts.some(t => t.isClosed);
            const n = tts.length;
            const size = n < 10 ? 30 : n < 50 ? 36 : n < 100 ? 42 : 48;
            const bounds = L.latLngBounds(tts.map(t => [t.lat, t.lng]));
            return (
              <Marker
                key={`c-${tts[0].lat},${tts[0].lng}-${n}`}
                position={[lat, lng]}
                icon={L.divIcon({
                  className: "",
                  html: `<div class="ua-cluster" style="width:${size}px;height:${size}px;">${n}${hasClosed ? `<div style="position:absolute;bottom:-5px;right:-5px;width:14px;height:14px;line-height:0;">${closedBadgeSvg(14)}</div>` : ""}</div>`,
                  iconSize: [size, size],
                  iconAnchor: [size / 2, size / 2],
                })}
                eventHandlers={{
                  click: () => {
                    const map = mapRef.current;
                    if (!map) return;
                    const target = Math.min(map.getBoundsZoom(bounds, false, L.point(40, 40)), CLUSTER_MAX_ZOOM + 1);
                    map.setView(bounds.getCenter(), Math.max(target, map.getZoom() + 1));
                  },
                }}
              />
            );
          })}
        </MapContainer>

        {/* Legend */}
        {mode === "points" ? (
        <div className="absolute bottom-6 left-6 z-[1000] bg-white/95 backdrop-blur-md p-4 rounded-2xl shadow-xl border border-black/5">
          <h4 className="font-bold text-sm text-gray-900 mb-3 uppercase tracking-wider">Легенда (Типи ТТ)</h4>
          <div className="space-y-2">
            {Object.entries(typeStyles).map(([type, style]) => (
              <div key={type} className="flex items-center gap-3">
                <div 
                  className="w-5 h-5 flex items-center justify-center"
                  dangerouslySetInnerHTML={{
                    __html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20">${getShapeSvg(style.shape, style.color)}</svg>`
                  }}
                />
                <span className="text-sm font-medium text-gray-700">{type}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 pt-3 border-t border-gray-200 flex items-center gap-3">
            <div className="w-5 h-5 flex items-center justify-center" dangerouslySetInnerHTML={{ __html: closedBadgeSvg(16) }} />
            <span className="text-sm font-medium text-gray-700">Зачинена ТТ</span>
          </div>
        </div>
        ) : (
          <div className="absolute bottom-6 left-6 z-[1000] bg-white/95 backdrop-blur-md p-4 rounded-2xl shadow-xl border border-black/5">
            <h4 className="font-bold text-sm text-gray-900 mb-1 uppercase tracking-wider">Працюючі ТТ</h4>
            <p className="text-xs text-gray-500 mb-3">з урахуванням фільтрів, без зачинених</p>
            <div className="space-y-1.5">
              {CHORO_STEPS.map(st => (
                <div key={st.label} className="flex items-center gap-3">
                  <span className="w-5 h-3.5 rounded-sm border border-black/10" style={{ background: st.color }} />
                  <span className="text-sm font-medium text-gray-700">{st.label}</span>
                </div>
              ))}
              <div className="flex items-center gap-3">
                <span className="w-5 h-3.5 rounded-sm border border-black/10 bg-slate-400/20" />
                <span className="text-sm font-medium text-gray-700">немає</span>
              </div>
            </div>
          </div>
        )}

        {/* Перемикач підкладки */}
        {Object.keys(BASEMAPS).length > 1 && (
        <div className="absolute top-16 right-4 z-[1000] flex items-center gap-1 p-1 rounded-xl bg-white/95 backdrop-blur-md shadow-xl border border-black/5">
          <Layers className="h-4 w-4 text-gray-500 mx-1" />
          {Object.entries(BASEMAPS).map(([id, b]) => (
            <button
              key={id}
              onClick={() => chooseBasemap(id)}
              className={`px-2 py-1 rounded-lg text-xs font-semibold transition-colors ${
                basemap === id ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-gray-100"
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
        )}

        {/* Перемикач режиму */}
        <div className="absolute top-4 right-4 z-[1000] flex p-1 rounded-xl bg-white/95 backdrop-blur-md shadow-xl border border-black/5">
          {[
            { id: "points", label: "Точки" },
            { id: "regions", label: "Області" },
          ].map(opt => (
            <button
              key={opt.id}
              onClick={() => setMode(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold transition-colors ${
                mode === opt.id ? "bg-indigo-600 text-white" : "text-gray-700 hover:bg-gray-100"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
