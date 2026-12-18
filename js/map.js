// Vector map (MapLibre GL + OpenFreeMap, free, no key). Crisp at every zoom, like the big map apps.
// Routes are drawn under the place labels with a soft shadow and a casing. Light and dark themes.

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const COLORS = {
  light: ['#1e8e3e', '#e8710a', '#d93025'],
  dark: ['#34a853', '#f29436', '#f2564a'], // a touch brighter so they glow on a dark map
};

export function createMap(container, { onSegmentClick, tooltip, theme = 'light' }) {
  let current = theme;
  const map = new maplibregl.Map({
    container,
    style: STYLES[current],
    center: [-78.82, 42.93],
    zoom: 10,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    fadeDuration: 0,
  });
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({
    compact: true,
    customAttribution: 'Weather <a href="https://open-meteo.com/">Open-Meteo</a> · Routes <a href="https://project-osrm.org/">OSRM</a>',
  }), 'bottom-left');
  const nav = new maplibregl.NavigationControl({ showCompass: false });

  let segments = [];
  let routeData = { type: 'FeatureCollection', features: [] };
  let pinData = { type: 'FeatureCollection', features: [] };
  const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: true, offset: 10, className: 'seg-pop', maxWidth: '260px' });

  // Runs on the first style and again after every theme switch (a new style drops our layers).
  function install() {
    calmBasemap(map, current);
    // Draw the route above every road and area layer, but under the labels. (Some styles mix early
    // label layers in between road layers, so "first label" is not enough.)
    const layers = map.getStyle().layers;
    let lastShape = -1;
    layers.forEach((l, k) => { if (l.type !== 'symbol') lastShape = k; });
    const firstSymbol = layers.slice(lastShape + 1).find((l) => l.type === 'symbol')?.id;
    const dark = current === 'dark';
    map.addSource('route', { type: 'geojson', data: routeData });
    map.addSource('pins', { type: 'geojson', data: pinData });
    const dim = ['case', ['==', ['get', 'dim'], 1], 0.35, 1];
    const c = COLORS[current];
    map.addLayer({ id: 'route-shadow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': dark ? '#000000' : '#3c4043', 'line-opacity': ['*', dark ? 0.5 : 0.22, dim], 'line-width': ['case', ['==', ['get', 'sel'], 1], 17, 14], 'line-blur': 3 } }, firstSymbol);
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': dark ? '#0d0f12' : '#ffffff', 'line-opacity': dim, 'line-width': ['case', ['==', ['get', 'sel'], 1], 14, 11] } }, firstSymbol);
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['coalesce', ['get', 'color'], c[0]],
        'line-opacity': dim,
        'line-width': ['case', ['==', ['get', 'sel'], 1], 9, 6.5],
      } }, firstSymbol);
    const fg = dark ? '#e8eaed' : '#1f1f1f';
    const bg = dark ? '#202124' : '#ffffff';
    map.addLayer({ id: 'pins', type: 'circle', source: 'pins', paint: {
      'circle-radius': 7,
      'circle-color': ['match', ['get', 'kind'], 'end', fg, bg],
      'circle-stroke-color': ['match', ['get', 'kind'], 'end', bg, fg],
      'circle-stroke-width': 3.5,
    } });
    // Start with the credits collapsed to the small (i) button, like other map apps.
    map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  }

  // Start as soon as the style is ready (not after every tile downloads), so slow phones never see an empty app.
  const ready = new Promise((resolve) => map.once('style.load', () => { install(); resolve(); }));

  map.on('mouseenter', 'route-line', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'route-line', () => { map.getCanvas().style.cursor = ''; });
  map.on('click', 'route-line', (e) => {
    const seg = segments[e.features[0].properties.i];
    popup.setLngLat(e.lngLat).setHTML(tooltip(seg)).addTo(map);
    onSegmentClick(seg);
  });

  const toFeature = (s, i, level = 0) => ({ type: 'Feature', properties: { i, level, sel: 0, dim: 0 }, geometry: { type: 'LineString', coordinates: s.coords.map(([lat, lon]) => [lon, lat]) } });
  const push = () => { map.getSource('route')?.setData(routeData); map.getSource('pins')?.setData(pinData); };

  return {
    ready,
    map,
    showZoom(on) { if (on && !map.hasControl(nav)) map.addControl(nav, 'bottom-right'); if (!on && map.hasControl(nav)) map.removeControl(nav); },
    setTheme(theme) {
      if (theme === current) return;
      current = theme;
      popup.remove();
      map.setStyle(STYLES[theme], { diff: false });
      map.once('style.load', install);
    },
    setRoute(segs, withPins) {
      segments = segs;
      popup.remove();
      routeData = { type: 'FeatureCollection', features: segs.map((s, i) => toFeature(s, i)) };
      pinData = { type: 'FeatureCollection', features: withPins && segs.length ? [
        { type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: [segs[0].coords[0][1], segs[0].coords[0][0]] } },
        { type: 'Feature', properties: { kind: 'end' }, geometry: { type: 'Point', coordinates: [segs.at(-1).coords.at(-1)[1], segs.at(-1).coords.at(-1)[0]] } },
      ] : [] };
      push();
    },
    // colors[i] (hex) for each segment; selected road name or null
    paint(colors, selected) {
      routeData = { type: 'FeatureCollection', features: segments.map((s, i) => {
        const f = toFeature(s, i);
        f.properties.color = colors[i];
        f.properties.sel = selected && s.road === selected ? 1 : 0;
        f.properties.dim = selected && s.road !== selected ? 1 : 0;
        return f;
      }) };
      push();
    },
    fit(segs, padding, animate) {
      if (!segs.length) return;
      const b = new maplibregl.LngLatBounds();
      for (const s of segs) for (const [lat, lon] of s.coords) b.extend([lon, lat]);
      map.fitBounds(b, { padding, maxZoom: 15, animate, duration: animate ? 600 : 0 });
    },
  };
}

// Quiet the basemap so the route colors carry the meaning.
function calmBasemap(map, theme) {
  const dark = theme === 'dark';
  const set = (id, prop, value) => { try { map.setPaintProperty(id, prop, value); } catch { /* layer lacks this property */ } };
  for (const layer of map.getStyle().layers) {
    const id = layer.id;
    // Hide clutter: road shields, one-way arrows, 3D buildings, bus stops and small shop icons. Major landmarks stay.
    if ((layer.type === 'symbol' && /shield|oneway|poi_transit|poi_r20|poi_r7/.test(id)) || layer.type === 'fill-extrusion') {
      map.setLayoutProperty(id, 'visibility', 'none');
      continue;
    }
    if (layer.type === 'background') set(id, 'background-color', dark ? '#14171b' : '#f4f5f7');
    if (layer.type === 'line' && layer['source-layer'] === 'transportation') {
      const casing = /casing/.test(id);
      set(id, 'line-color', dark ? (casing ? '#1b1e23' : '#363b43') : (casing ? '#d5d8dc' : '#ffffff'));
    }
    if (layer.type === 'fill' && /building/.test(id)) set(id, 'fill-color', dark ? '#1d2025' : '#e9ebee');
    if (dark && layer.type === 'fill' && /^water$/.test(id)) set(id, 'fill-color', '#16222f');
    if (layer.type === 'fill' && /landuse_(residential|commercial|industrial|retail)|^landuse$|hospital|school/.test(id)) set(id, 'fill-color', dark ? '#181b1f' : '#f1f2f4');
    if (dark && layer.type === 'fill' && /park|wood|grass/.test(id)) set(id, 'fill-color', '#16211b');
    if (dark && layer.type === 'symbol') { set(id, 'text-color', '#9aa0a6'); set(id, 'text-halo-color', '#14171b'); }
  }
}
