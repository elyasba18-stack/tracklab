import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { tileSource, useCartoKey } from '../mapConfig';

/**
 * Carte sombre (V8) : Leaflet, fondu dans le noir OLED. Tuiles CARTO Dark Matter si
 * l'utilisateur a saisi sa clé CARTO, sinon tuiles OpenStreetMap assombries en CSS
 * (`mapConfig.ts`). Seule ressource réseau de l'app avec Gemini : les tuiles (zone
 * affichée), mises en cache par le Service Worker pour un usage hors ligne.
 * Attribution OpenStreetMap (et CARTO) obligatoire, toujours affichée.
 */

/** Centre par défaut avant toute localisation (Paris). */
const DEFAULT_CENTER: L.LatLngTuple = [48.8566, 2.3522];

interface DarkMapProps {
  /** Tracé affiché (points posés ou trace GPS). */
  path: ReadonlyArray<readonly [number, number]>;
  /** Afficher un repère sur chaque point (tracé manuel). */
  showVertices?: boolean;
  /** Position actuelle (point bleu-acier), suivie si `follow`. */
  position?: readonly [number, number] | null;
  follow?: boolean;
  /** Toucher la carte (tracé manuel). */
  onTap?: (point: [number, number]) => void;
  /** Recadrer sur le tracé quand cette clé change (parcours chargé). */
  fitKey?: string | number;
  /** Recentrer sur cette position quand elle change (« Me localiser »). */
  centerOn?: readonly [number, number] | null;
  ariaLabel: string;
}

export function DarkMap({ path, showVertices = false, position = null, follow = false, onTap, fitKey, centerOn, ariaLabel }: DarkMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<L.LayerGroup | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const cartoKey = useCartoKey();
  const source = tileSource(cartoKey);
  const tapHandler = useRef(onTap);
  tapHandler.current = onTap;

  // Création unique de la carte.
  useEffect(() => {
    if (!container.current || map.current) return;
    const instance = L.map(container.current, {
      center: DEFAULT_CENTER,
      zoom: 14,
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
    });
    instance.attributionControl.setPrefix(false);
    L.control.zoom({ position: 'topright' }).addTo(instance);
    layers.current = L.layerGroup().addTo(instance);
    instance.on('click', (e: L.LeafletMouseEvent) => tapHandler.current?.([e.latlng.lat, e.latlng.lng]));
    map.current = instance;
    // La carte peut naître dans un conteneur pas encore dimensionné.
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      instance.remove();
      map.current = null;
      layers.current = null;
      tiles.current = null;
    };
  }, []);

  // Fond de carte : recréé quand la clé CARTO change.
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    tiles.current?.remove();
    tiles.current = L.tileLayer(source.url, { attribution: source.attribution, maxZoom: source.maxZoom, detectRetina: !source.filtered }).addTo(instance);
  }, [source.url, source.attribution, source.maxZoom, source.filtered]);

  // Tracé, repères, position.
  useEffect(() => {
    const group = layers.current;
    if (!group) return;
    group.clearLayers();
    const latlngs = path.map(([lat, lng]) => L.latLng(lat, lng));
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: '#E5E5EA', weight: 4, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    }
    if (showVertices) {
      latlngs.forEach((ll, i) =>
        L.circleMarker(ll, {
          radius: i === 0 ? 7 : 5,
          color: i === 0 ? '#34C759' : '#E5E5EA',
          weight: 2,
          fillColor: '#000000',
          fillOpacity: 1,
        }).addTo(group),
      );
    }
    if (position) {
      L.circleMarker(L.latLng(position[0], position[1]), { radius: 8, color: '#000000', weight: 3, fillColor: '#8E9BAE', fillOpacity: 1 }).addTo(group);
      if (follow) map.current?.panTo(L.latLng(position[0], position[1]), { animate: true });
    }
  }, [path, showVertices, position, follow]);

  // Recadrage sur un parcours chargé.
  useEffect(() => {
    if (!map.current || fitKey === undefined || path.length === 0) return;
    if (path.length === 1) map.current.setView(L.latLng(path[0]![0], path[0]![1]), 16);
    else map.current.fitBounds(L.latLngBounds(path.map(([lat, lng]) => L.latLng(lat, lng))), { padding: [32, 32] });
  }, [fitKey]);

  useEffect(() => {
    if (map.current && centerOn) map.current.setView(L.latLng(centerOn[0], centerOn[1]), Math.max(map.current.getZoom(), 16));
  }, [centerOn]);

  return <div ref={container} className={`dark-map${source.filtered ? ' dark-map--filtered' : ''}`} role="application" aria-label={ariaLabel} />;
}
