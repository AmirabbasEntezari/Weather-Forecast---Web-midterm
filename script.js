const search = document.querySelector('#search');
const input = document.querySelector('#city');
const submit = document.querySelector('#submit');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
const recent = document.querySelector('#recent');
const unit = document.querySelector('#unit');
const weather = document.querySelector('#weather');
const currentCard = document.querySelector('#current');
const forecast = document.querySelector('#forecast');
const numbers = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
const weekdays = new Intl.DateTimeFormat('fa-IR', { weekday: 'long', timeZone: 'UTC' });
const ttl = 30 * 60 * 1000;
const networkError = 'ارتباط با سرویس هواشناسی برقرار نشد. دوباره تلاش کنید.';
const conditions = [
  [[0], 'صاف', '☀️'],
  [[1, 2], 'کمی ابری', '🌤️'],
  [[3], 'ابری', '☁️'],
  [[45, 48], 'مه', '🌫️'],
  [[51, 53, 55, 56, 57], 'نم‌نم باران', '🌦️'],
  [[61, 63, 65, 66, 67], 'باران', '🌧️'],
  [[71, 73, 75, 77], 'برف', '❄️'],
  [[80, 81, 82], 'رگبار باران', '🌧️'],
  [[85, 86], 'رگبار برف', '🌨️'],
  [[95, 96, 99], 'رعد و برق', '⛈️'],
];

let history = readStorage('weather:recent') ?? [];
let fahrenheit = readStorage('weather:fahrenheit') === true;
let displayed;

// Allow the app to run when storage is disabled or an entry is corrupt.
function readStorage(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

// Storage failures must not prevent a successful weather display.
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current session can still display weather and change units.
  }
}

// Forecast cache and recency refer to locations by coordinates.
function cityKey(city) {
  return `weather:${city.latitude}:${city.longitude}`;
}

// Treat HTTP errors as failures alongside rejected fetch calls.
async function getJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.json();
}

// Attach API strings as text instead of interpreting them as markup.
function element(tag, value, className = '') {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  return node;
}

// Find the same WMO group for weather labels and page colors.
function weatherCondition(code) {
  for (const group of conditions) {
    if (group[0].includes(code)) return group;
  }
}

// Use a shared condition description and icon for every card.
function condition(code) {
  const group = weatherCondition(code);
  return group ? `${group[2]} ${group[1]}` : '❔ نامشخص';
}

// Convert the original Celsius value only when formatting.
function temperature(value) {
  if (!Number.isFinite(value)) return 'نامشخص';
  const converted = fahrenheit ? value * 9 / 5 + 32 : value;
  return `${numbers.format(converted)} °${fahrenheit ? 'F' : 'C'}`;
}

// Preserve missing values instead of displaying them as zero.
function measurement(value, suffix) {
  return Number.isFinite(value) ? `${numbers.format(value)} ${suffix}` : 'نامشخص';
}

// Rebuild visible temperatures from the same API response on unit changes.
function renderWeather() {
  const { city, data } = displayed;
  const { current, daily } = data;
  const metrics = element('div', '', 'metrics');
  metrics.append(
    element('p', `دمای احساسی ${temperature(current.apparent_temperature)}`),
    element('p', `رطوبت ${measurement(current.relative_humidity_2m, '٪')}`),
    element('p', `سرعت باد ${measurement(current.wind_speed_10m, 'کیلومتر بر ساعت')}`)
  );
  currentCard.classList.toggle('is-night', current.is_day === 0);
  currentCard.dataset.condition = weatherCondition(current.weather_code)?.[0][0] ?? '';
  currentCard.querySelector('#current-details').replaceChildren(
    element('h2', [city.name, city.country].filter(Boolean).join('، ')),
    element('p', temperature(current.temperature_2m), 'temperature'),
    element('p', condition(current.weather_code)),
    metrics
  );

  forecast.replaceChildren();
  for (let index = 0; index < 7; index++) {
    const card = element('article', '', 'day');
    // Keep the API's calendar date regardless of the viewer's time zone.
    const date = new Date(`${daily.time[index]}T00:00:00Z`);
    card.append(
      element('h3', index === 0 ? 'امروز' : weekdays.format(date)),
      element('p', condition(daily.weather_code[index]), 'condition'),
      element('p', `بیشینه ${temperature(daily.temperature_2m_max[index])}`),
      element('p', `کمینه ${temperature(daily.temperature_2m_min[index])}`),
      element('p', `بارش ${measurement(daily.precipitation_probability_max[index], '٪')}`)
    );
    forecast.append(card);
  }
  weather.hidden = false;
}

// Build city buttons for either the search results or the recent list.
function renderCities(container, cities, detailed) {
  container.replaceChildren();
  for (const city of cities) {
    const label = detailed ? [city.name, city.admin1, city.country].filter(Boolean).join('، ') : city.name;
    const button = element('button', label);
    button.type = 'button';
    // Route stored coordinates directly to the forecast flow.
    button.addEventListener('click', async () => {
      if (submit.disabled) return;
      await runRequest(loadWeather, city);
    });
    container.append(button);
  }
}

// Display the five most recently viewed locations.
function renderHistory() {
  document.querySelector('#history').hidden = history.length === 0;
  renderCities(recent, history, false);
}

// Replace weather only after recovering a forecast for the selected city.
async function loadWeather(city) {
  results.replaceChildren();
  weather.hidden = true;
  displayed = null;
  const key = cityKey(city);
  const cached = readStorage(key);
  const age = Date.now() - cached?.fetchedAt;
  let data;
  if (cached?.data && age >= 0 && age < ttl) {
    data = cached.data;
    status.textContent = `داده از حافظهٔ موقت — دریافت‌شده ${numbers.format(Math.floor(age / 60000))} دقیقه پیش`;
  } else {
    const query = new URLSearchParams({
      latitude: city.latitude,
      longitude: city.longitude,
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: '7',
    });
    try {
      data = await getJSON(`https://api.open-meteo.com/v1/forecast?${query}`);
      writeStorage(key, { data, fetchedAt: Date.now() });
      status.textContent = '';
    } catch (error) {
      if (!cached?.data) throw error;
      data = cached.data;
      status.textContent = `${networkError} دادهٔ قدیمی نمایش داده می‌شود.`;
    }
  }
  displayed = { city, data };
  renderWeather();
  // Move an existing location to the front and keep at most five.
  history = [city, ...history.filter(function (previous) {
    // Deduplicate aliases that resolve to the same location.
    return cityKey(previous) !== key;
  })].slice(0, 5);
  writeStorage('weather:recent', history);
  renderHistory();
}

// Reuse the same busy state for geocoding and direct forecast requests.
async function runRequest(action, value) {
  submit.disabled = true;
  status.textContent = 'در حال دریافت اطلاعات…';
  try {
    await action(value);
  } catch {
    status.textContent = networkError;
  } finally {
    submit.disabled = false;
  }
}

// Fetch the candidate cities and require a choice when several match.
async function findCity(name) {
  const query = new URLSearchParams({ name, count: '5', language: 'fa' });
  const { results: cities } = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?${query}`);
  if (!cities?.length) {
    status.textContent = 'شهری با این نام پیدا نشد';
  } else if (cities.length === 1) {
    await loadWeather(cities[0]);
  } else {
    status.textContent = 'شهر مورد نظر را انتخاب کنید.';
    renderCities(results, cities, true);
  }
}

// Handle both Enter and button submission without navigating away.
search.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const name = input.value.trim();
  results.replaceChildren();
  if (!name) {
    status.textContent = 'نام شهر را وارد کنید.';
    return;
  }
  weather.hidden = true;
  displayed = null;
  await runRequest(findCity, name);
});

// Announce the active temperature scale on the toggle.
function renderUnit() {
  unit.textContent = fahrenheit ? '°F' : '°C';
  unit.setAttribute('aria-label', fahrenheit ? 'تغییر واحد از فارنهایت به سلسیوس' : 'تغییر واحد از سلسیوس به فارنهایت');
}

// Persist the preference and redraw without touching either API.
unit.addEventListener('click', () => {
  fahrenheit = !fahrenheit;
  writeStorage('weather:fahrenheit', fahrenheit);
  renderUnit();
  if (displayed) renderWeather();
});

renderUnit();
renderHistory();
