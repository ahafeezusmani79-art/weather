  // ── NAV ──
const API_KEY = "bffd2dcbe9793eaa35457eb9c5435c6f";

const cityInput      = document.getElementById("cityInput");
const searchButton   = document.getElementById("searchButton");
const unitC          = document.getElementById("unitC");
const unitF          = document.getElementById("unitF");

const HOURLY_FORECAST_HOURS = 24;
let currentWeatherData  = null;
let currentForecastData = null;
let useFahrenheit       = false;
let refreshTimer        = null;
let clockTimer          = null;

/* ───────── Unit helpers ───────── */
function toF(c) { return c * 9 / 5 + 32; }
function fmt(c) {
  const val = useFahrenheit ? Math.round(toF(c)) : Math.round(c);
  return `${val}`;
}
function unitLabel() { return useFahrenheit ? "°F" : "°C"; }

function applyUnits() {
  if (!currentWeatherData || !currentForecastData) return;
  unitC.classList.toggle("active", !useFahrenheit);
  unitF.classList.toggle("active",  useFahrenheit);

  const d = currentWeatherData;
  document.getElementById("temp").innerText    = fmt(getDisplayTempRaw(d, currentForecastData));
  document.getElementById("feels").innerText   = `${fmt(d.main.feels_like)}${unitLabel()}`;
  renderDailyForecast(d, currentForecastData);
  const hours = buildHourlyForecast(d, currentForecastData);
  renderTemperatureChart(hours);
}

unitC.addEventListener("click", () => { useFahrenheit = false; applyUnits(); });
unitF.addEventListener("click", () => { useFahrenheit = true;  applyUnits(); });

/* ───────── Tab switching ───────── */
document.querySelectorAll(".tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
  });
});

/* ───────── Fetch ───────── */
async function getWeather(cityName = cityInput.value) {
  const city = cityName.trim();
  if (!city) { showStatus("Type a city name first"); cityInput.focus(); return; }

  const weatherUrl  = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${API_KEY}&units=metric`;
  const forecastUrl = `https://api.openweathermap.org/data/2.5/forecast?q=${encodeURIComponent(city)}&appid=${API_KEY}&units=metric`;

  setLoading(true);
  renderLoadingForecast();

  try {
    const [wr, fr] = await Promise.all([fetch(weatherUrl), fetch(forecastUrl)]);
    const weatherData  = await wr.json();
    const forecastData = await fr.json();

    if (!wr.ok) throw new Error(weatherData.message || "Weather data unavailable");
    if (!fr.ok) throw new Error("Hourly forecast unavailable");

    updateCurrentWeather(weatherData, forecastData);
    updateForecast(weatherData, forecastData);
    scheduleAutoRefresh(weatherData.name);
  } catch (err) {
    showStatus(err.message === "city not found" ? "City not found" : err.message);
    clearForecast();
  } finally {
    setLoading(false);
  }
}

function updateCurrentWeather(data, forecastData) {
  currentWeatherData  = data;
  currentForecastData = forecastData;

  document.getElementById("city").innerText      = data.name;
  document.getElementById("temp").innerText      = fmt(getDisplayTempRaw(data, forecastData));
  document.getElementById("condition").innerText = toTitleCase(data.weather[0].description);
  document.getElementById("humidity").innerText  = `${data.main.humidity}%`;
  document.getElementById("wind").innerText      = `${Math.round(data.wind.speed * 3.6)} km/h`;
  document.getElementById("pressure").innerText  = `${data.main.pressure} hPa`;
  document.getElementById("feels").innerText     = `${fmt(data.main.feels_like)}${unitLabel()}`;
  document.getElementById("icon").src            = `https://openweathermap.org/img/wn/${data.weather[0].icon}@4x.png`;

  const precip = forecastData.list[0]?.pop ? Math.round(forecastData.list[0].pop * 100) : 0;
  document.getElementById("precipitation").innerText = `${precip}%`;

  startLiveClock(data.timezone);
}

function updateForecast(currentData, forecastData) {
  const hours = buildHourlyForecast(currentData, forecastData);
  const firstDate = getCityDate(Date.now(), currentData.timezone).toISOString().slice(0, 10);
  document.getElementById("forecast").innerHTML = hours.map(h => `<span>${formatHourlyTime(h.time, firstDate)}</span>`).join("");
  renderTemperatureChart(hours);
  renderDailyForecast(currentData, forecastData);
}

/* ───────── Hourly helpers ───────── */
function getDisplayTempRaw(currentData, forecastData) {
  const nearestMax = forecastData?.list?.[0]?.main?.temp_max;
  return Math.max(currentData.main.temp, nearestMax || currentData.main.temp);
}

function buildHourlyForecast(currentData, forecastData) {
  if (!forecastData.list || forecastData.list.length < 4) throw new Error("Hourly forecast needs more data");

  const now = Date.now();
  const anchors = [
    { timestamp: now, temperature: getDisplayTempRaw(currentData, forecastData), description: currentData.weather[0].description, icon: currentData.weather[0].icon },
    ...forecastData.list.map(item => ({ timestamp: item.dt * 1000, temperature: item.main.temp, description: item.weather[0].description, icon: item.weather[0].icon }))
  ]
    .filter(a => a.timestamp >= now - 30 * 60 * 1000)
    .sort((a, b) => a.timestamp - b.timestamp);

  return Array.from({ length: HOURLY_FORECAST_HOURS }, (_, i) => {
    const ts      = now + i * 3600 * 1000;
    const next    = anchors.find(a => a.timestamp >= ts)        || anchors[anchors.length - 1];
    const prev    = [...anchors].reverse().find(a => a.timestamp <= ts) || anchors[0];
    return { time: getCityDate(ts, currentData.timezone).toISOString(), temperature: interpolate(prev, next, ts), description: next.description, icon: next.icon };
  });
}

function interpolate(prev, next, ts) {
  if (prev.timestamp === next.timestamp) return next.temperature;
  const p = (ts - prev.timestamp) / (next.timestamp - prev.timestamp);
  return prev.temperature + (next.temperature - prev.temperature) * Math.max(0, Math.min(1, p));
}

/* ───────── Chart ───────── */
function renderTemperatureChart(hours) {
  const temps = hours.map(h => useFahrenheit ? Math.round(toF(h.temperature)) : Math.round(h.temperature));
  const min = Math.min(...temps) - 1;
  const max = Math.max(...temps) + 1;
  const W   = Math.max(660, (temps.length - 1) * 72);
  const H   = 96;
  const PAD = 18;
  const xStep = W / (temps.length - 1);

  const pts = temps.map((t, i) => ({
    x: Math.round(i * xStep),
    y: Math.round(PAD + (max - t) / (max - min || 1) * 58),
    t
  }));

  const chart = document.getElementById("tempChart");
  chart.setAttribute("viewBox", `0 0 ${W} 120`);
  chart.style.width = `${W}px`;
  document.getElementById("forecast").style.gridTemplateColumns = `repeat(${temps.length}, ${Math.round(W / temps.length)}px)`;
  document.getElementById("chartLine").setAttribute("points", pts.map(p => `${p.x},${p.y}`).join(" "));
  document.getElementById("chartFill").setAttribute("points", `0,${H} ${pts.map(p => `${p.x},${p.y}`).join(" ")} ${W},${H}`);
  document.getElementById("chartLabels").innerHTML = pts.map((p, i) => `
    <text x="${p.x}" y="${Math.max(12, p.y - 10)}" text-anchor="${i === 0 ? "start" : "middle"}">${p.t}</text>
  `).join("");
}

/* ───────── Daily forecast ───────── */
function renderDailyForecast(currentData, forecastData) {
  const days = padDailyForecast(groupForecastByDay(currentData, forecastData), currentData.timezone).slice(0, 8);
  document.getElementById("dailyForecast").innerHTML = days.map((day, i) => `
    <div class="day-card${i === 0 ? " active" : ""}">
      <p>${day.label}</p>
      <img src="https://openweathermap.org/img/wn/${day.icon}@2x.png" alt="${escapeHtml(day.description)}">
      <strong>${fmt(day.high)}&deg;</strong>
      <span>${fmt(day.low)}&deg;</span>
    </div>
  `).join("");
}

function groupForecastByDay(currentData, forecastData) {
  const today = {
    label: new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(getCityDate(Date.now(), currentData.timezone)),
    high: currentData.main.temp_max,
    low:  currentData.main.temp_min,
    icon: currentData.weather[0].icon,
    description: currentData.weather[0].description
  };
  const grouped = new Map([[today.label, today]]);

  forecastData.list.forEach(item => {
    const label    = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(getCityDate(item.dt * 1000, currentData.timezone));
    const existing = grouped.get(label);
    if (!existing) {
      grouped.set(label, { label, high: item.main.temp_max, low: item.main.temp_min, icon: item.weather[0].icon, description: item.weather[0].description });
    } else {
      existing.high = Math.max(existing.high, item.main.temp_max);
      existing.low  = Math.min(existing.low,  item.main.temp_min);
    }
  });

  return [...grouped.values()];
}

function padDailyForecast(days, timezoneOffset) {
  const padded   = [...days];
  const fallback = days[days.length - 1] || days[0];
  while (padded.length < 8 && fallback) {
    const ts    = Date.now() + padded.length * 86400 * 1000;
    const label = new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(getCityDate(ts, timezoneOffset));
    padded.push({ ...fallback, label });
  }
  return padded;
}

/* ───────── UI helpers ───────── */
function renderLoadingForecast() {
  document.getElementById("forecast").innerHTML = Array.from({ length: HOURLY_FORECAST_HOURS }, () => "<span>--</span>").join("");
  document.getElementById("dailyForecast").innerHTML = "";
}

function clearForecast() {
  document.getElementById("forecast").innerHTML = Array.from({ length: HOURLY_FORECAST_HOURS }, () => "<span>--</span>").join("");
  document.getElementById("dailyForecast").innerHTML = "";
}

function setLoading(v) {
  searchButton.disabled  = v;
  searchButton.innerText = v ? "…" : "Go";
}

function showStatus(msg) {
  document.getElementById("condition").innerText = msg;
}

function toTitleCase(v) { return v.replace(/\b\w/g, l => l.toUpperCase()); }

function escapeHtml(v) {
  return v.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#039;");
}

/* ───────── Clock ───────── */
function formatCityDateTime(ts, offset) {
  return new Intl.DateTimeFormat("en", {
    weekday: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC"
  }).format(getCityDate(ts, offset));
}

function startLiveClock(offset) {
  clearInterval(clockTimer);
  const tick = () => { document.getElementById("dateTime").innerText = formatCityDateTime(Date.now(), offset); };
  tick();
  clockTimer = setInterval(tick, 1000);
}

function scheduleAutoRefresh(city) {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => getWeather(city), 10 * 60 * 1000);
}

/* ───────── Formatting ───────── */
function formatHourlyTime(localISO, firstDate) {
  const [date, time] = localISO.split("T");
  const hour = Number(time.split(":")[0]);
  const disp = `${hour % 12 || 12} ${hour >= 12 ? "PM" : "AM"}`;
  return date === firstDate ? disp : `${date.slice(5).replace("-","/")} ${disp}`;
}

function getCityDate(ts, offset) {
  const utc = ts + new Date(ts).getTimezoneOffset() * 60000;
  return new Date(utc + offset * 1000);
}

/* ───────── Events ───────── */
cityInput.addEventListener("keydown", e => { if (e.key === "Enter") getWeather(); });
searchButton.addEventListener("click", () => getWeather());

getWeather("Karachi");