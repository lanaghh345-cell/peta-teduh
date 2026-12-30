const categories = {
  shade: { name: "Tempat teduh", icon: "♧" },
  water: { name: "Air minum", icon: "◉" },
  rest: { name: "Ruang istirahat", icon: "⌂" },
};

const defaultCenter = { lat: -6.9175, lon: 107.6191 };
const storageKey = "peta-teduh-places-v1";
const tileSize = 256;
const minZoom = 12;
const maxZoom = 18;
let center = { ...defaultCenter };
let zoom = 15;
let userLocation = null;
let localPlaces = readSavedPlaces();
let places = [...localPlaces];
let activeFilter = "all";
let searchQuery = "";
let selectedId = null;
let newestFirst = false;
let pointsError = false;
let pointsController = null;
let pointsRequestId = 0;
let weatherRequestId = 0;
let toastTimer;
let refreshTimer;
let pickLocationMode = false;
let suppressMapClick = false;
let dragState = null;
let renderFrame = 0;

const placeList = document.querySelector("#place-list");
const markerLayer = document.querySelector("#map-markers");
const mapArt = document.querySelector("#map-art");
const tileLayer = document.querySelector("#map-tiles");
const emptyState = document.querySelector("#empty-state");
const count = document.querySelector("#result-count");
const dialog = document.querySelector("#report-dialog");
const reportForm = document.querySelector("#report-form");

function readSavedPlaces() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => item
      && typeof item.id === "string"
      && typeof item.name === "string"
      && categories[item.category]
      && Number.isFinite(Number(item.lat))
      && Number.isFinite(Number(item.lon)));
  } catch (error) {
    console.warn("Data lokasi tersimpan tidak dapat dibaca.", error);
    return [];
  }
}

function savePlaces() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(localPlaces));
    return true;
  } catch (error) {
    console.error("Lokasi baru tidak dapat disimpan di perangkat ini.", error);
    return false;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function latLonToWorld({ lat, lon }, atZoom = zoom) {
  const scale = tileSize * (2 ** atZoom);
  const safeLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const sin = Math.sin((safeLat * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

function worldToLatLon({ x, y }, atZoom = zoom) {
  const scale = tileSize * (2 ** atZoom);
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat, lon };
}

function renderMap() {
  const width = mapArt.clientWidth;
  const height = mapArt.clientHeight;
  if (!width || !height) return;

  const centerPixel = latLonToWorld(center);
  const minX = Math.floor((centerPixel.x - width / 2) / tileSize) - 1;
  const maxX = Math.floor((centerPixel.x + width / 2) / tileSize) + 1;
  const minY = Math.max(0, Math.floor((centerPixel.y - height / 2) / tileSize) - 1);
  const maxY = Math.min((2 ** zoom) - 1, Math.floor((centerPixel.y + height / 2) / tileSize) + 1);
  const wanted = new Set();

  for (let tileX = minX; tileX <= maxX; tileX += 1) {
    for (let tileY = minY; tileY <= maxY; tileY += 1) {
      const wrappedX = ((tileX % (2 ** zoom)) + (2 ** zoom)) % (2 ** zoom);
      const key = `${zoom}/${wrappedX}/${tileY}`;
      wanted.add(key);
      let tile = tileLayer.querySelector(`[data-tile="${key}"]`);
      if (!tile) {
        tile = document.createElement("img");
        tile.className = "map-tile";
        tile.dataset.tile = key;
        tile.alt = "";
        tile.draggable = false;
        tile.addEventListener("load", () => {
          tile.classList.remove("tile-failed");
          if (!tileLayer.querySelector(".tile-failed")) document.querySelector("#map-tile-error").classList.add("hidden");
        });
        tile.addEventListener("error", () => {
          if (!tile.isConnected) return;
          tile.classList.add("tile-failed");
          document.querySelector("#map-tile-error").classList.remove("hidden");
        });
        tile.src = `https://tile.openstreetmap.org/${key}.png`;
        tileLayer.append(tile);
      }
      tile.style.left = `${tileX * tileSize - centerPixel.x + width / 2}px`;
      tile.style.top = `${tileY * tileSize - centerPixel.y + height / 2}px`;
    }
  }

  tileLayer.querySelectorAll(".map-tile").forEach((tile) => {
    if (!wanted.has(tile.dataset.tile)) tile.remove();
  });
  renderMarkers(centerPixel, width, height);
}

function renderMarkers(centerPixel, width, height) {
  const shown = visiblePlaces();
  const ordered = newestFirst
    ? [...shown].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
    : [...shown].sort((a, b) => distanceKm(center, a) - distanceKm(center, b));

  markerLayer.innerHTML = ordered.map((place) => {
    const type = categories[place.category];
    const point = latLonToWorld(place);
    const x = Math.round(point.x - centerPixel.x + width / 2);
    const y = Math.round(point.y - centerPixel.y + height / 2);
    if (x < -30 || y < -30 || x > width + 30 || y > height + 30) return "";
    return `<button class="map-marker marker-${place.category}${selectedId === place.id ? " active" : ""}" style="left:${x}px;top:${y}px" data-place-id="${escapeHtml(place.id)}" type="button" aria-label="${escapeHtml(place.name)}"><span>${type.icon}</span></button>`;
  }).join("");

  const userMarker = document.querySelector("#map-you");
  if (userLocation) {
    const point = latLonToWorld(userLocation);
    userMarker.style.left = `${Math.round(point.x - centerPixel.x + width / 2)}px`;
    userMarker.style.top = `${Math.round(point.y - centerPixel.y + height / 2)}px`;
    userMarker.classList.remove("hidden");
  } else {
    userMarker.classList.add("hidden");
  }
}

function distanceKm(a, b) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const value = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function formatDistance(place) {
  const distance = distanceKm(center, place);
  return distance < 1 ? `${Math.max(10, Math.round(distance * 1000 / 10) * 10)} m` : `${distance.toFixed(1)} km`;
}

function visiblePlaces() {
  const query = searchQuery.toLocaleLowerCase("id");
  return places.filter((place) => {
    const matchesCategory = activeFilter === "all" || place.category === activeFilter;
    const matchesSearch = !query
      || `${place.name} ${place.address} ${categories[place.category].name}`.toLocaleLowerCase("id").includes(query);
    return matchesCategory && matchesSearch;
  });
}

function render() {
  const shown = visiblePlaces();
  const ordered = newestFirst
    ? [...shown].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
    : [...shown].sort((a, b) => distanceKm(center, a) - distanceKm(center, b));
  count.textContent = String(shown.length);
  placeList.innerHTML = ordered.map((place) => {
    const type = categories[place.category];
    return `<article class="place-card type-${place.category}${selectedId === place.id ? " highlighted" : ""}" data-place-id="${escapeHtml(place.id)}" tabindex="0" role="button" aria-label="Lihat ${escapeHtml(place.name)} di peta">
      <div class="place-symbol" aria-hidden="true">${type.icon}</div>
      <div class="place-info"><h3 class="place-name">${escapeHtml(place.name)}</h3>
        <p class="place-address" title="${escapeHtml(place.address)}">${escapeHtml(place.address)}</p>
        <div class="place-meta"><span class="place-category">${type.name}</span><span class="place-distance">${formatDistance(place)}</span></div>
      </div>
      <span class="place-badge">${place.userAdded ? "Perangkat ini" : "OpenStreetMap"}</span>
    </article>`;
  }).join("");

  const noResults = shown.length === 0;
  emptyState.classList.toggle("hidden", !noResults);
  placeList.classList.toggle("hidden", noResults);
  document.querySelector("#empty-message").textContent = pointsError && localPlaces.length === 0
    ? "Data lokasi gagal dimuat. Periksa koneksi lalu coba perbarui."
    : searchQuery || activeFilter !== "all"
      ? "Coba kata kunci lain atau pilih filter yang berbeda."
      : "Belum ada tempat terpetakan di area ini. Geser peta atau coba lagi nanti.";

  const centerPixel = latLonToWorld(center);
  renderMarkers(centerPixel, mapArt.clientWidth, mapArt.clientHeight);
}

function selectPlace(id, recenterMap = false) {
  const place = places.find((item) => item.id === id);
  if (!place) return;
  selectedId = id;
  if (recenterMap) {
    center = { lat: place.lat, lon: place.lon };
    setAreaLabel("Area peta");
    renderMap();
    refreshNearbyData();
  }
  render();
  const card = [...placeList.querySelectorAll(".place-card")].find((item) => item.dataset.placeId === id);
  if (card && window.matchMedia("(max-width: 650px)").matches) {
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

function setAreaLabel(label) {
  document.querySelector("#area-name").textContent = label;
  document.querySelector("#map-status").innerHTML = `<span></span> ${escapeHtml(label.toLocaleUpperCase("id"))}`;
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3500);
}

function weatherDescription(code, isDay) {
  if (code === 0) return isDay ? ["Cerah", "☀"] : ["Cerah", "☾"];
  if ([1, 2].includes(code)) return ["Cerah berawan", "⛅"];
  if (code === 3) return ["Mendung", "☁"];
  if ([45, 48].includes(code)) return ["Berkabut", "🌫"];
  if ([51, 53, 55, 56, 57].includes(code)) return ["Gerimis", "🌦"];
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return ["Hujan", "🌧"];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ["Salju", "🌨"];
  if ([95, 96, 99].includes(code)) return ["Badai petir", "⛈"];
  return ["Cuaca terkini", "⛅"];
}

async function loadWeather() {
  const requestId = ++weatherRequestId;
  const reading = document.querySelector("#weather-reading");
  const tip = document.querySelector("#weather-tip");
  try {
    const params = new URLSearchParams({
      latitude: String(center.lat),
      longitude: String(center.lon),
      current: "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m",
      timezone: "auto",
    });
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!response.ok) throw new Error(`Open-Meteo merespons ${response.status}`);
    const data = await response.json();
    if (requestId !== weatherRequestId) return;
    const current = data.current;
    if (!current || !Number.isFinite(current.temperature_2m)) throw new Error("Data cuaca terkini tidak lengkap.");
    const [description, icon] = weatherDescription(current.weather_code, current.is_day === 1);
    document.querySelector("#weather-icon").textContent = icon;
    reading.textContent = `${description}, ${Math.round(current.temperature_2m)}°C`;
    const feelsLike = Math.round(current.apparent_temperature);
    const wind = Math.round(current.wind_speed_10m);
    tip.textContent = `Terasa ${feelsLike}° · Angin ${wind} km/j · ${formatTime()}`;
    document.querySelector(".weather-card").setAttribute("aria-label", `Cuaca terkini: ${description}, ${Math.round(current.temperature_2m)} derajat Celsius`);
  } catch (error) {
    if (requestId !== weatherRequestId) return;
    console.error("Cuaca terkini tidak dapat dimuat.", error);
    reading.textContent = "Cuaca tidak tersedia";
    tip.textContent = "Gagal menghubungi Open-Meteo";
  }
}

function categoryFromTags(tags) {
  if (tags.amenity === "drinking_water" || tags.drinking_water === "yes") return "water";
  if (["park", "garden"].includes(tags.leisure) || ["wood", "grass"].includes(tags.natural)) return "shade";
  if (["bench", "library", "community_centre"].includes(tags.amenity) || tags.shelter === "yes") return "rest";
  return null;
}

function mapOsmElement(element) {
  const tags = element.tags || {};
  const category = categoryFromTags(tags);
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  if (!category || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const address = [tags["addr:street"], tags["addr:suburb"], tags["addr:city"]].filter(Boolean).join(", ");
  return {
    id: `osm-${element.type}-${element.id}`,
    name: tags.name || `${categories[category].name} tanpa nama`,
    address: address || tags.description || "Lokasi dari OpenStreetMap",
    category,
    lat,
    lon,
    userAdded: false,
  };
}

function setPointsStatus(message, isError = false) {
  const status = document.querySelector("#points-status");
  status.classList.toggle("status-error", isError);
  status.innerHTML = `<i></i> ${escapeHtml(message)}`;
}

async function loadNearbyPlaces() {
  const requestId = ++pointsRequestId;
  pointsController?.abort();
  pointsController = new AbortController();
  const radius = 2500;
  const query = `[out:json][timeout:25];(nwr(around:${radius},${center.lat},${center.lon})["amenity"="drinking_water"];nwr(around:${radius},${center.lat},${center.lon})["drinking_water"="yes"];nwr(around:${radius},${center.lat},${center.lon})["leisure"~"^(park|garden)$"];nwr(around:${radius},${center.lat},${center.lon})["natural"~"^(wood|grass)$"];nwr(around:${radius},${center.lat},${center.lon})["amenity"~"^(bench|library|community_centre)$"];nwr(around:${radius},${center.lat},${center.lon})["shelter"="yes"];);out center tags;`;
  setPointsStatus("Mengambil titik OpenStreetMap…");

  try {
    const params = new URLSearchParams({ data: query });
    const response = await fetch(`https://overpass-api.de/api/interpreter?${params}`, { signal: pointsController.signal });
    if (!response.ok) throw new Error(`Overpass API merespons ${response.status}`);
    const data = await response.json();
    if (requestId !== pointsRequestId) return;
    if (!Array.isArray(data.elements)) throw new Error("Data lokasi dari OpenStreetMap tidak valid.");
    const unique = new Map();
    data.elements.forEach((element) => {
      const place = mapOsmElement(element);
      if (place) unique.set(place.id, place);
    });
    places = [...unique.values(), ...localPlaces];
    pointsError = false;
    setPointsStatus(`${unique.size} titik OpenStreetMap · diperbarui ${formatTime()}`);
    render();
  } catch (error) {
    if (error.name === "AbortError" || requestId !== pointsRequestId) return;
    console.error("Lokasi sekitar tidak dapat dimuat dari OpenStreetMap.", error);
    pointsError = true;
    places = [...localPlaces];
    setPointsStatus("Data OpenStreetMap tidak tersedia · coba lagi", true);
    render();
  }
}

function refreshNearbyData() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    loadNearbyPlaces();
    loadWeather();
  }, 650);
}

function refreshAllData() {
  loadNearbyPlaces();
  loadWeather();
}

function openDialog() {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function chooseMapPoint(event) {
  const rect = mapArt.getBoundingClientRect();
  const centerPixel = latLonToWorld(center);
  const location = worldToLatLon({
    x: centerPixel.x + event.clientX - rect.left - rect.width / 2,
    y: centerPixel.y + event.clientY - rect.top - rect.height / 2,
  });
  document.querySelector("#place-lat").value = location.lat.toFixed(6);
  document.querySelector("#place-lon").value = location.lon.toFixed(6);
  document.querySelector("#coordinate-status").textContent = `${location.lat.toFixed(5)}, ${location.lon.toFixed(5)}`;
  pickLocationMode = false;
  mapArt.classList.remove("choosing-location");
  render();
  openDialog();
}

function updateCenter(nextCenter, areaLabel) {
  center = {
    lat: Math.max(-85, Math.min(85, nextCenter.lat)),
    lon: Math.max(-180, Math.min(180, nextCenter.lon)),
  };
  setAreaLabel(areaLabel);
  renderMap();
  render();
  refreshAllData();
}

function requestUserLocation() {
  if (!navigator.geolocation) {
    showToast("Browser ini tidak mendukung akses lokasi.");
    return;
  }
  showToast("Meminta izin lokasi perangkat…");
  navigator.geolocation.getCurrentPosition((position) => {
    userLocation = { lat: position.coords.latitude, lon: position.coords.longitude };
    updateCenter(userLocation, "Lokasiku");
    showToast("Peta dan cuaca diperbarui untuk lokasimu.");
  }, (error) => {
    const messages = {
      1: "Izin lokasi ditolak. Area Bandung tetap digunakan.",
      2: "Lokasi perangkat tidak dapat ditentukan.",
      3: "Permintaan lokasi melewati batas waktu.",
    };
    showToast(messages[error.code] || "Lokasi perangkat tidak tersedia.");
  }, { enableHighAccuracy: false, maximumAge: 300000, timeout: 10000 });
}

document.querySelectorAll(".filter-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    activeFilter = chip.dataset.filter;
    document.querySelector(".filter-chip.selected")?.classList.remove("selected");
    chip.classList.add("selected");
    selectedId = null;
    render();
  });
});

document.querySelector("#location-search").addEventListener("input", (event) => {
  searchQuery = event.target.value.trim();
  selectedId = null;
  render();
});
document.querySelector("#search-form").addEventListener("submit", (event) => event.preventDefault());
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    document.querySelector("#location-search").focus();
  }
  if (event.key === "Escape" && dialog.open) dialog.close();
});

placeList.addEventListener("click", (event) => {
  const card = event.target.closest("[data-place-id]");
  if (!card) return;
  selectPlace(card.dataset.placeId, true);
});
placeList.addEventListener("keydown", (event) => {
  const card = event.target.closest("[data-place-id]");
  if (card && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    selectPlace(card.dataset.placeId, true);
  }
});
markerLayer.addEventListener("click", (event) => {
  const marker = event.target.closest("[data-place-id]");
  if (marker) selectPlace(marker.dataset.placeId);
});

document.querySelector("#sort-button").addEventListener("click", (event) => {
  newestFirst = !newestFirst;
  event.currentTarget.innerHTML = newestFirst ? 'Terbaru <span aria-hidden="true">⌄</span>' : 'Terdekat <span aria-hidden="true">⌄</span>';
  render();
});
document.querySelector("#area-button").addEventListener("click", requestUserLocation);
function changeZoom(step) {
  const nextZoom = Math.max(minZoom, Math.min(maxZoom, zoom + step));
  if (nextZoom === zoom) return;
  zoom = nextZoom;
  renderMap();
  refreshNearbyData();
}
document.querySelector("#zoom-in").addEventListener("click", () => changeZoom(1));
document.querySelector("#zoom-out").addEventListener("click", () => changeZoom(-1));
document.querySelector("#recenter-button").addEventListener("click", () => {
  if (userLocation) updateCenter(userLocation, "Lokasiku");
  else updateCenter(defaultCenter, "Bandung, Jawa Barat");
});
document.querySelector("#refresh-data").addEventListener("click", refreshAllData);
document.querySelector("#learn-more").addEventListener("click", (event) => {
  event.preventDefault();
  openDialog();
});
document.querySelector("#open-report").addEventListener("click", openDialog);
document.querySelector("#note-report").addEventListener("click", openDialog);
document.querySelector("#close-dialog").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});
document.querySelector("#choose-coordinates").addEventListener("click", () => {
  pickLocationMode = true;
  dialog.close();
  mapArt.classList.add("choosing-location");
  showToast("Ketuk peta untuk memilih titik lokasi.");
});

mapArt.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.target.closest("button")) return;
  dragState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    startCenter: latLonToWorld(center),
    moved: false,
  };
  mapArt.setPointerCapture(event.pointerId);
});
mapArt.addEventListener("pointermove", (event) => {
  if (!dragState || dragState.pointerId !== event.pointerId) return;
  const dx = event.clientX - dragState.startX;
  const dy = event.clientY - dragState.startY;
  if (Math.abs(dx) + Math.abs(dy) > 4) dragState.moved = true;
  if (!dragState.moved) return;
  center = worldToLatLon({ x: dragState.startCenter.x - dx, y: dragState.startCenter.y - dy });
  if (!renderFrame) renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    renderMap();
  });
});
mapArt.addEventListener("pointerup", (event) => {
  if (!dragState || dragState.pointerId !== event.pointerId) return;
  const moved = dragState.moved;
  dragState = null;
  if (moved) {
    suppressMapClick = true;
    mapArt.classList.add("dragging");
    setAreaLabel("Area peta");
    refreshNearbyData();
    setTimeout(() => {
      suppressMapClick = false;
      mapArt.classList.remove("dragging");
    }, 150);
  }
});
mapArt.addEventListener("pointercancel", () => { dragState = null; });
mapArt.addEventListener("click", (event) => {
  if (suppressMapClick || event.target.closest("button")) return;
  if (pickLocationMode) chooseMapPoint(event);
});
mapArt.addEventListener("wheel", (event) => {
  event.preventDefault();
  changeZoom(event.deltaY < 0 ? 1 : -1);
}, { passive: false });

reportForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!reportForm.reportValidity()) return;
  const form = new FormData(reportForm);
  const category = String(form.get("category"));
  const lat = Number(form.get("lat"));
  const lon = Number(form.get("lon"));
  if (!categories[category]) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    showToast("Pilih titik lokasinya di peta terlebih dahulu.");
    return;
  }
  const name = String(form.get("name")).trim();
  const address = String(form.get("address")).trim();
  if (!name || !address) return;
  const place = {
    id: `local-${Date.now()}`,
    name,
    address,
    category,
    lat,
    lon,
    note: String(form.get("note") || "").trim(),
    userAdded: true,
    addedAt: Date.now(),
  };
  localPlaces.push(place);
  places = [...places.filter((item) => !item.userAdded), ...localPlaces];
  const saved = savePlaces();
  activeFilter = "all";
  searchQuery = "";
  selectedId = place.id;
  document.querySelector("#location-search").value = "";
  document.querySelector(".filter-chip.selected")?.classList.remove("selected");
  document.querySelector('[data-filter="all"]').classList.add("selected");
  document.querySelector("#coordinate-status").textContent = "Belum dipilih";
  render();
  reportForm.reset();
  dialog.close();
  showToast(saved ? "Lokasi ditambahkan dan disimpan di perangkat ini." : "Lokasi tampil sementara, tetapi gagal disimpan di perangkat.");
});

new ResizeObserver(() => renderMap()).observe(mapArt);
render();
requestAnimationFrame(renderMap);
refreshAllData();
setInterval(() => {
  if (document.visibilityState === "visible") refreshAllData();
}, 10 * 60 * 1000);
