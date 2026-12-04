import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { tileSource, useCartoKey } from '../mapConfig';
import { readLastPosition } from '../lastPosition';
import { PALETTE } from '../theme';

/**
 * Carte sombre (V8) : Leaflet, fondu dans le noir OLED. Tuiles CARTO Dark Matter si
 * l'utilisateur a saisi sa clé CARTO, sinon tuiles OpenStreetMap assombries en CSS
 * (`mapConfig.ts`). Seule ressource réseau de l'app avec Gemini : les tuiles (zone
 * affichée), mises en cache par le Service Worker pour un usage hors ligne.
 * Attribution OpenStreetMap (et CARTO) obligatoire, toujours affichée.
 */

/** Centre de repli tant qu'aucune position n'a jamais été connue (Paris). */
const FALLBACK_CENTER: L.LatLngTuple = [48.8566, 2.3522];

/** Position : point titane / bleu acier avec halo pulsant (CSS, coupé avec Reduce Motion). */
const HERE_ICON = L.divIcon({
  className: 'map-here',
  html: '<span class="map-here-pulse"></span><span class="map-here-dot"></span>',
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

/** Segment coloré selon la vitesse (synthèse de course). */
export interface ColoredSegment {
  from: readonly [number, number];
  to: readonly [number, number];
  color: string;
}

interface DarkMapProps {
  /** Tracé affiché (points posés ou trace GPS). */
  path: ReadonlyArray<readonly [number, number]>;
  /** Tracé coloré par segment (remplace la ligne unie de `path`). */
  segments?: readonly ColoredSegment[] | null;
  /** Afficher un repère sur chaque point (tracé manuel). */
  showVertices?: boolean;
  /** Position actuelle (point bleu-acier), suivie si `follow`. */
  position?: readonly [number, number] | null;
  /** Rayon de précision de la position (m) : cercle discret autour du point. */
  accuracy?: number | null;
  follow?: boolean;
  /** Toucher la carte (tracé manuel). */
  onTap?: (point: [number, number]) => void;
  /** Recadrer sur le tracé quand cette clé change (parcours chargé). */
  fitKey?: string | number;
  /** Recentrer sur cette position quand elle change (« Me localiser »). */
  centerOn?: readonly [number, number] | null;
  ariaLabel: string;
}

export function DarkMap({ path, segments = null, showVertices = false, position = null, accuracy = null, follow = false, onTap, fitKey, centerOn, ariaLabel }: DarkMapProps) {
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
    // Centrage instantané sur la dernière position connue, avant même le fix GPS.
    const last = readLastPosition();
    const instance = L.map(container.current, {
      center: last ? [last.lat, last.lng] : FALLBACK_CENTER,
      zoom: last ? 16 : 13,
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
    if (segments && segments.length > 0) {
      for (const segment of segments) {
        L.polyline([L.latLng(segment.from[0], segment.from[1]), L.latLng(segment.to[0], segment.to[1])], {
          color: segment.color,
          weight: 5,
          opacity: 0.95,
          lineCap: 'round',
        }).addTo(group);
      }
    } else if (latlngs.length > 1) {
      L.polyline(latlngs, { color: PALETTE.accent, weight: 4, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    }
    if (showVertices) {
      latlngs.forEach((ll, i) =>
        L.circleMarker(ll, {
          radius: i === 0 ? 7 : 5,
          color: i === 0 ? PALETTE.green : PALETTE.accent,
          weight: 2,
          fillColor: PALETTE.black,
          fillOpacity: 1,
        }).addTo(group),
      );
    }
    if (position) {
      if (accuracy && accuracy > 0) {
        L.circle(L.latLng(position[0], position[1]), {
          radius: accuracy,
          color: PALETTE.steel,
          weight: 1,
          opacity: 0.45,
          fillColor: PALETTE.steel,
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(group);
      }
      L.marker(L.latLng(position[0], position[1]), { icon: HERE_ICON, interactive: false, keyboard: false }).addTo(group);
      if (follow) map.current?.panTo(L.latLng(position[0], position[1]), { animate: true });
    }
  }, [path, segments, showVertices, position, accuracy, follow]);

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
