/***** ELEMENTS *****/
const elements = {
  predictionForm: document.getElementById('predictionForm'),
  locationSearch: document.getElementById('locationSearch'),
  latitudeInput: document.getElementById('latitude'),
  longitudeInput: document.getElementById('longitude'),
  dateInput: document.getElementById('date'),
  seatsInput: document.getElementById('seats'),
  output: document.getElementById('predictionOutput'),
  loader: document.getElementById('loader'),
  resultSection: document.getElementById('resultSection'),
  resetBtn: document.getElementById('resetBtn'),
  historyList: document.getElementById('predictionHistory'),
  historySection: document.getElementById('historySection'),
  locationError: document.getElementById('locationError'),
  dateError: document.getElementById('dateError'),
  seatsError: document.getElementById('seatsError'),
  addResourceBtn: document.getElementById('addResourceBtn'),
  customResourcesContainer: document.getElementById('customResources'),
  notificationContainer: document.getElementById('notificationContainer'),

  // tab buttons
  predictionTabBtn: document.querySelector('.tab-btn[data-tab="prediction"]'),
  wasteTabBtn: document.querySelector('.tab-btn[data-tab="waste"]'),
  compostTabBtn: document.querySelector('.tab-btn[data-tab="compost"]'),
  donationTabBtn: document.querySelector('.tab-btn[data-tab="donation"]'),

  // tab panes
  predictionTab: document.getElementById('predictionTab'),
  wasteTabContent: document.getElementById('wasteTabContent'),
  compostTabContent: document.getElementById('compostTabContent'),
  donationTabContent: document.getElementById('donationTabContent'),

  // waste/contact form
  wasteForm: document.getElementById('wasteForm'),
  restaurantName: document.getElementById('restaurantName'),
  email: document.getElementById('email'),
  wasteMessage: document.getElementById('wasteMessage'),
  restaurantNameError: document.getElementById('restaurantNameError'),
  emailError: document.getElementById('emailError'),
  wasteMessageError: document.getElementById('wasteMessageError'),

  // compost form
  compostForm: document.getElementById('compostForm'),
  compostRestaurantName: document.getElementById('compostRestaurantName'),
  compostEmail: document.getElementById('compostEmail'),
  compostMessage: document.getElementById('compostMessage'),
  compostRestaurantNameError: document.getElementById('compostRestaurantNameError'),
  compostEmailError: document.getElementById('compostEmailError'),
  compostMessageError: document.getElementById('compostMessageError'),

  // donation form
  donationForm: document.getElementById('donationForm'),
  donationItemsContainer: document.getElementById('donationItems'),
  addDonationItemBtn: document.getElementById('addDonationItemBtn'),
  donationItemsError: document.getElementById('donationItemsError'),
  donationRestaurantName: document.getElementById('donationRestaurantName'),
  donationEmail: document.getElementById('donationEmail'),
  donationMessage: document.getElementById('donationMessage'),
  donationRestaurantNameError: document.getElementById('donationRestaurantNameError'),
  donationEmailError: document.getElementById('donationEmailError'),
  donationMessageError: document.getElementById('donationMessageError'),

  donateNowBtn: document.getElementById('donateNowBtn'),

  // learning panel
  learningPanel: document.getElementById('learningPanel'),
  actualGuests: document.getElementById('actualGuests'),
  actualGuestsError: document.getElementById('actualGuestsError'),
  learnWeather: document.getElementById('learnWeather'),
  learnHoliday: document.getElementById('learnHoliday'),
  saveActualsBtn: document.getElementById('saveActualsBtn'),
};

/***** STATE *****/
let predictionHistory = JSON.parse(localStorage.getItem('predictionHistory')) || [];
let customTrainingData = JSON.parse(localStorage.getItem('rp_training_data') || '[]'); // [density,dow,hol,weather,seatsFeature,label]
let aiModel = null;
let map, marker;
let lastPredictionContext = null;
let lastPredResult = null; // {date, predicted}

/***** CONSTANTS *****/
const WEATHER_CODE = {
  'Clear':0, 'Mainly Clear':0, 'Partly Cloudy':3, 'Cloudy':3,
  'Fog':3, 'Foggy':3,
  'Light Drizzle':1, 'Moderate Drizzle':1, 'Dense Drizzle':1,
  'Light Rain':1, 'Moderate Rain':1, 'Heavy Rain':1,
  'Light Snow':2, 'Moderate Snow':2, 'Heavy Snow':2
};
const CLUSTER_DISTANCE_M = 30;

/***** SEAT SCALING (unlimited seats, bounded feature) *****/
let seatScale = parseFloat(localStorage.getItem('rp_seat_scale')) || 200; // adaptive typical capacity
function seatFeature(seats){
  const S = Math.max(1, seatScale);
  return seats / (S + seats); // 0..1 (stable for very large seats)
}
function updateSeatScaleWith(seats){
  if (!Number.isFinite(seats) || seats < 0) return;
  const alpha = 0.2; // EMA
  seatScale = Math.max(1, Math.round((1 - alpha) * seatScale + alpha * seats));
  localStorage.setItem('rp_seat_scale', String(seatScale));
}

/***** UTILITIES *****/
function showNotification(message, type='success') {
  const n = document.createElement('div');
  n.className = `notification ${type}`;
  n.innerHTML = `
    <i class="fas ${type==='success'?'fa-check-circle':'fa-exclamation-circle'}"></i>
    ${message}
    <button class="btn btn-dismiss" aria-label="Dismiss notification"><i class="fas fa-times"></i></button>
  `;
  elements.notificationContainer.appendChild(n);
  n.querySelector('.btn-dismiss').addEventListener('click', () => n.remove());
  setTimeout(() => n.remove(), 6000);
}
function todayISO() {
  const now = new Date();
  const m = String(now.getMonth()+1).padStart(2,'0');
  const d = String(now.getDate()).padStart(2,'0');
  return `${now.getFullYear()}-${m}-${d}`;
}
function isValidISODate(s){
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime());
}
function haversineMeters(aLat,aLng,bLat,bLng){
  const R=6371000, toRad=d=>d*Math.PI/180;
  const dLat=toRad(bLat-aLat), dLng=toRad(bLng-aLng);
  const s1=Math.sin(dLat/2), s2=Math.sin(dLng/2);
  const aa=s1*s1 + Math.cos(toRad(aLat))*Math.cos(toRad(bLat))*s2*s2;
  return 2*R*Math.asin(Math.sqrt(aa));
}
function nearBy(aLat,aLng,bLat,bLng,within=CLUSTER_DISTANCE_M){
  if ([aLat,aLng,bLat,bLng].some(v=>typeof v!=='number'||Number.isNaN(v))) return false;
  return haversineMeters(aLat,aLng,bLat,bLng) <= within;
}
function mergeResourceStrings(existing, incoming){
  const clean = s => (s||'').split(/[•,]/).map(x=>x.trim()).filter(Boolean);
  const oldArr = clean(existing), newArr = clean(incoming);
  const seen = new Set(oldArr.map(x=>x.toLowerCase()));
  newArr.forEach(x=>{ if(!seen.has(x.toLowerCase())) oldArr.push(x); });
  return oldArr.join(' • ');
}

/***** MAP *****/
function initMap() {
  map = L.map('map').setView([51.2799, -0.7403], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap', maxZoom: 18
  }).addTo(map);
  marker = L.marker([51.2799, -0.7403]).addTo(map);

  map.on('click', function(e) {
    const lat = +e.latlng.lat.toFixed(4);
    const lon = +e.latlng.lng.toFixed(4);
    if (isUKLocation(lat, lon)) {
      updateLocation(lat, lon);
      elements.locationSearch.value = `Lat: ${lat}, Lon: ${lon}`;
      elements.locationError.style.display = 'none';
    } else {
      showNotification('Please select a location within the UK', 'error');
    }
  });
}
function updateLocation(lat, lon) {
  elements.latitudeInput.value = lat;
  elements.longitudeInput.value = lon;
  if (marker) map.removeLayer(marker);
  marker = L.marker([lat, lon]).addTo(map);
  map.setView([lat, lon], 12);
}
function isUKLocation(lat, lon) { return lat >= 49.9 && lat <= 60.8 && lon >= -8.6 && lon <= 1.8; }

/***** GEO *****/
async function geocodeLocation(query) {
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&countrycodes=GB&limit=1`;
    const resp = await fetch(url, { headers: { 'User-Agent': 'RestaurantPredictor/1.0' } });
    if (!resp.ok) throw new Error(`Geocoding HTTP error: ${resp.status}`);
    const data = await resp.json();
    if (data.length > 0) {
      const { lat, lon } = data[0];
      if (isUKLocation(+lat, +lon)) {
        updateLocation(+lat, +lon);
        elements.locationError.style.display = 'none';
        return true;
      } else { showNotification('Location must be in the UK', 'error'); return false; }
    } else { showNotification('Location not found', 'error'); return false; }
  } catch (err) {
    console.error('Geocoding error:', err.message);
    showNotification('Geocoding failed, using provided coordinates', 'warning');
    const lat = +elements.latitudeInput.value, lon = +elements.longitudeInput.value;
    if (lat && lon && isUKLocation(lat, lon)) { updateLocation(lat, lon); return true; }
    return false;
  }
}
async function reverseGeocode(lat, lon) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&addressdetails=1&countrycodes=GB`;
    const resp = await fetch(url, { headers: { 'User-Agent': 'RestaurantPredictor/1.0' } });
    if (!resp.ok) throw new Error(`Reverse geocoding HTTP error: ${resp.status}`);
    const data = await resp.json();
    return data.display_name || 'Unknown Location, UK';
  } catch (err) { console.error('Reverse geocoding error:', err.message); return 'Guildford, UK'; }
}

/***** WEATHER (High-accuracy blend: Open-Meteo + MET Norway) *****/
function hourInRange(dateStr, isoHour, startH, endH){
  if (!isoHour.startsWith(dateStr)) return false;
  const h = Number(isoHour.substring(11,13));
  return h >= startH && h < endH;
}
function labelFromPrecip(p){
  if (p >= 0.8 || p >= 8) return 'Heavy Rain';
  if (p >= 0.4 || p >= 2) return 'Moderate Rain';
  if (p >  0.1 || p >  0) return 'Light Rain';
  return 'Partly Cloudy';
}
function preferWorseRain(a,b){
  const order = ['Clear','Mainly Clear','Partly Cloudy','Cloudy','Fog','Light Drizzle','Moderate Drizzle','Dense Drizzle','Light Rain','Moderate Rain','Heavy Rain','Light Snow','Moderate Snow','Heavy Snow'];
  const ia = order.indexOf(a), ib = order.indexOf(b);
  if (ia === -1 && ib === -1) return 'Cloudy';
  if (ia === -1) return b;
  if (ib === -1) return a;
  return ia > ib ? a : b;
}
async function _omHourly(lat, lon, date) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,precipitation,precipitation_probability,relative_humidity_2m,wind_speed_10m,weathercode&start_date=${date}&end_date=${date}&timezone=auto`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Open-Meteo hourly ${r.status}`);
  return r.json();
}
async function _omArchive(lat, lon, date) {
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&hourly=temperature_2m,precipitation,relative_humidity_2m,wind_speed_10m,weathercode&start_date=${date}&end_date=${date}&timezone=auto`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Open-Meteo archive ${r.status}`);
  return r.json();
}
async function _metNo(lat, lon) {
  const r = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`, {
    headers: { 'User-Agent': 'RestaurantPredictor/1.0 contact@example.com' }
  });
  if (!r.ok) throw new Error(`met.no ${r.status}`);
  return r.json();
}
async function getWeatherSummary(lat, lon, date) {
  const today = todayISO();
  const isPast = date < today;

  try {
    if (isPast) {
      const a = await _omArchive(lat, lon, date);
      const hours = a?.hourly?.time || [];
      const t = a?.hourly?.temperature_2m || [];
      const p = a?.hourly?.precipitation || [];
      const rh = a?.hourly?.relative_humidity_2m || [];
      const w = a?.hourly?.wind_speed_10m || [];

      const inService = hours.map((h,i)=>({
        h, temp:t[i], precip:p[i], hum:rh[i], wind:w[i]
      })).filter(x=> hourInRange(date, x.h, 12, 20)); // 12–20

      const temps = inService.map(x=>x.temp);
      const tempMin = Math.min(...temps), tempMax = Math.max(...temps);
      const precipSum = inService.reduce((s,x)=>s + (x.precip||0), 0);
      const humAvg = Math.round(inService.reduce((s,x)=>s+(x.hum||0),0)/inService.length || 0);
      const windAvg = Math.round(inService.reduce((s,x)=>s+(x.wind||0),0)/inService.length || 0);
      const label = labelFromPrecip(precipSum);

      return { label, tempMin, tempMax, precipProb: null, windKph: windAvg, humidity: humAvg, sources:['Open-Meteo (archive)'] };
    }

    const [om, mn] = await Promise.all([_omHourly(lat, lon, date), _metNo(lat, lon)]);
    const oh = om?.hourly || {};
    const hours = oh.time || [];
    const t = oh.temperature_2m || [];
    const pp = oh.precipitation_probability || [];
    const p = oh.precipitation || [];
    const rh = oh.relative_humidity_2m || [];
    const w = oh.wind_speed_10m || [];

    const omService = hours.map((h,i)=>({
      h, temp:t[i], pprob:pp?.[i] ?? null, precip:p?.[i] ?? 0, hum:rh?.[i] ?? null, wind:w?.[i] ?? null
    })).filter(x=> hourInRange(date, x.h, 12, 20));

    const omTempMin = Math.min(...omService.map(x=>x.temp));
    const omTempMax = Math.max(...omService.map(x=>x.temp));
    const omPprobMax = Math.max(...omService.map(x=> (x.pprob ?? 0)));
    const omPrecipSum = omService.reduce((s,x)=>s+(x.precip||0),0);
    const omHumAvg = Math.round(omService.reduce((s,x)=>s+(x.hum||0),0)/omService.length || 0);
    const omWindAvg = Math.round(omService.reduce((s,x)=>s+(x.wind||0),0)/omService.length || 0);
    const omLabel = labelFromPrecip(Math.max(omPprobMax/100, omPrecipSum));

    const ts = mn?.properties?.timeseries || [];
    const mnService = ts.filter(o=> hourInRange(date, o.time, 12, 20));
    const mnTemps = mnService.map(o => o.data?.instant?.details?.air_temperature).filter(Number.isFinite);
    const mnWind = mnService.map(o => o.data?.instant?.details?.wind_speed).filter(Number.isFinite);
    const mnHum  = mnService.map(o => o.data?.instant?.details?.relative_humidity).filter(Number.isFinite);

    const mnTempMin = Math.min(...mnTemps), mnTempMax = Math.max(...mnTemps);
    const mnWindAvg = Math.round(mnWind.reduce((s,x)=>s+x,0)/mnWind.length || 0);
    const mnHumAvg  = Math.round(mnHum.reduce((s,x)=>s+x,0)/mnHum.length || 0);

    const symCodes = mnService.map(o => (o.data?.next_1_hours?.summary?.symbol_code) || (o.data?.next_6_hours?.summary?.symbol_code) || '').filter(Boolean);
    const hasHeavy = symCodes.some(s=>/heavy_rain|rainshowers_heavy|thunderstorm/.test(s));
    const hasModerate = symCodes.some(s=>/rain|rainshowers|sleet/.test(s));
    const mnLabel = hasHeavy ? 'Heavy Rain' : hasModerate ? 'Moderate Rain' : 'Partly Cloudy';

    const label = preferWorseRain(omLabel, mnLabel);
    const tempMin = Math.round(((Number.isFinite(omTempMin)?omTempMin:mnTempMin) + (Number.isFinite(mnTempMin)?mnTempMin:omTempMin))/2);
    const tempMax = Math.round(((Number.isFinite(omTempMax)?omTempMax:mnTempMax) + (Number.isFinite(mnTempMax)?mnTempMax:omTempMax))/2);
    const precipProb = Number.isFinite(omPprobMax) ? Math.round(omPprobMax) : (hasModerate||hasHeavy ? 60 : 20);
    const windKph = Math.round(((omWindAvg||0) + (mnWindAvg||0))/2);
    const humidity = Math.round(((omHumAvg||0) + (mnHumAvg||0))/2);

    return { label, tempMin, tempMax, precipProb, windKph, humidity, sources:['Open-Meteo','MET Norway'] };
  } catch (err) {
    console.error('Weather blend error:', err);
    return { label:'Cloudy', tempMin:null, tempMax:null, precipProb:null, windKph:null, humidity:null, sources:['Fallback'] };
  }
}

/***** UK CALENDAR (weekends + GB bank holidays) *****/
function getUKCalendarInfo(dateStr){
  const dt = new Date(`${dateStr}T12:00:00`);
  const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const dow = dt.getDay();
  const name = days[dow];
  const isSaturday = dow === 6;
  const isSunday = dow === 0;
  const isWeekend = isSaturday || isSunday;
  return { dow, name, isSaturday, isSunday, isWeekend };
}
const fetchHoliday = async (date) => {
  try{
    const year = date.split('-')[0];
    const resp = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/GB`);
    if (!resp.ok) throw new Error(`Holiday API HTTP error: ${resp.status}`);
    const holidays = await resp.json();
    return holidays.some(h => h.date === date);
  }catch(err){ console.error('Holiday fetch error:', err.message); return false; }
};

/***** AI / TRAINING *****/
const seedTrainingData = [
  // density, dow(0..1), hol(0/1), weather(0..1), seatsFeature(0..1), label
  [0.9,0,0,0,0.1,0.75],[0.9,0,0,1,0.1,0.70],[0.9,5/6,1,0,0.2,0.95],[0.9,5/6,0,2/3,0.2,0.80],
  [0.6,2/6,0,0,0.5,0.65],[0.6,2/6,0,1,0.5,0.60],[0.6,6/6,1,1/3,0.8,0.85],[0.6,6/6,0,0,0.8,0.75],
  [0.2,0,0,0,0.3,0.55],[0.2,0,0,1,0.3,0.50],[0.2,5/6,1,0,0.4,0.70],[0.2,2/6,0,1,0.6,0.50],
  [0.2,6/6,1,1/3,0.7,0.65],[0.2,6/6,0,0,0.7,0.60]
];

async function trainAIModel(force=false) {
  if (aiModel && !force) return aiModel;
  try {
    const all = seedTrainingData.concat(customTrainingData || []);
    const xsArr = all.map(d => d.slice(0,5));
    const ysArr = all.map(d => [d[5]]);
    const xs = tf.tensor2d(xsArr);
    const ys = tf.tensor2d(ysArr);

    aiModel = tf.sequential();
    aiModel.add(tf.layers.dense({ units: 16, activation: 'relu', inputShape: [5] }));
    aiModel.add(tf.layers.dense({ units: 8, activation: 'relu' }));
    aiModel.add(tf.layers.dense({ units: 1, activation: 'sigmoid' }));
    aiModel.compile({ optimizer: 'adam', loss: 'meanSquaredError' });

    await aiModel.fit(xs, ys, { epochs: 120, batchSize: 8, shuffle: true, verbose: 0 });
    xs.dispose(); ys.dispose();
    return aiModel;
  } catch (err) {
    console.error('AI model training error:', err.message);
    return null;
  }
}

function estimateDensity(lat, lon) {
  const centers = [
    { lat: 51.5074, lon: -0.1278, density: 0.9 },
    { lat: 53.4830, lon: -2.2446, density: 0.6 },
    { lat: 52.4862, lon: -1.8904, density: 0.6 },
    { lat: 55.8642, lon: -4.2518, density: 0.5 },
    { lat: 51.2799, lon: -0.7403, density: 0.4 }
  ];
  let minD = Infinity, density = 0.2;
  centers.forEach(c => {
    const d = Math.sqrt((lat - c.lat) ** 2 + (lon - c.lon) ** 2);
    if (d < minD && d < 0.5) { minD = d; density = c.density; }
  });
  return density;
}

// Calendar boost for weekends & bank holidays
function applyCalendarBoost(baseGuests, seats, calInfo, isHoliday){
  let mult = 1.0;
  if (calInfo?.isSaturday) mult += 0.18;   // +18% on Saturdays
  if (calInfo?.isSunday)   mult += 0.12;   // +12% on Sundays
  if (isHoliday)           mult += 0.10;   // +10% on GB bank holidays
  const boosted = Math.round(baseGuests * mult);
  return Math.max(0, Math.min(seats, boosted));
}

async function predictGuests(lat, lon, date, seats, weatherLabel, isHoliday, calInfo) {
  try {
    const model = await trainAIModel();
    const density = estimateDensity(lat, lon);
    const dayOfWeek = new Date(date).getDay();
    const weatherCode = WEATHER_CODE[weatherLabel] ?? 3;

    const seatsFeat = seatFeature(seats); // unlimited seats, bounded feature

    if (model) {
      const input = tf.tensor2d([[density, dayOfWeek/6, isHoliday?1:0, weatherCode/3, seatsFeat]]);
      const prediction = model.predict(input);
      const ratio = prediction.dataSync()[0]; // 0..1
      input.dispose(); prediction.dispose();
      lastPredictionContext = { density, dayOfWeek, isHoliday, weatherCode, seats };
      const baseGuests = Math.round(ratio * seats);
      return applyCalendarBoost(baseGuests, seats, calInfo, isHoliday);
    } else {
      throw new Error('AI model unavailable');
    }
  } catch (err) {
    console.error('Guest prediction error:', err.message);
    const density = estimateDensity(lat, lon);
    lastPredictionContext = { density, dayOfWeek:new Date(date).getDay(), isHoliday, weatherCode:(WEATHER_CODE[weatherLabel]??3), seats };
    let expected = Math.floor(seats * 0.65);
    if (/Rain|Snow/i.test(weatherLabel)) expected -= Math.ceil(seats * 0.02);
    if (/Clear/i.test(weatherLabel)) expected += Math.ceil(seats * 0.02);
    if (isHoliday) expected += Math.ceil(seats * 0.03);
    const calInfo2 = getUKCalendarInfo(date);
    expected = applyCalendarBoost(expected, seats, calInfo2, isHoliday);
    return Math.max(0, Math.min(seats, expected));
  }
}

/***** CUSTOM FIELDS UI *****/
const addCustomResourceInput = () => {
  const el = document.createElement('div');
  el.className='custom-resource-input'; el.setAttribute('role','listitem');
  el.innerHTML = `
    <input type="text" placeholder="Resource Name (e.g., Salt)" class="custom-resource-name" aria-label="Custom resource name">
    <input type="number" placeholder="Amount per Guest" class="custom-resource-amount" min="0" step="0.01" aria-label="Amount per guest">
    <select class="custom-resource-unit" aria-label="Unit of measurement">
      <option value="kg">kg</option><option value="L">L</option><option value="units">units</option><option value="g">g</option>
    </select>
    <button type="button" class="btn btn-remove" aria-label="Remove resource"><i class="fas fa-trash"></i></button>
  `;
  elements.customResourcesContainer.appendChild(el);
  el.querySelector('.btn-remove').addEventListener('click', ()=>el.remove());
};
const addDonationItemInput = () => {
  const el = document.createElement('div');
  el.className='donation-item-input'; el.setAttribute('role','listitem');
  el.innerHTML = `
    <input type="text" placeholder="Item Name (e.g., Pizza)" class="donation-item-name" aria-label="Donation item name">
    <input type="number" placeholder="Quantity" class="donation-item-quantity" min="0" step="0.1" aria-label="Donation item quantity">
    <select class="donation-item-unit" aria-label="Unit of measurement">
      <option value="units">units</option><option value="kg">kg</option><option value="portions">portions</option><option value="L">L</option>
    </select>
    <button type="button" class="btn btn-remove" aria-label="Remove donation item"><i class="fas fa-trash"></i></button>
    <span class="error-message" role="alert"></span>
  `;
  elements.donationItemsContainer.appendChild(el);
  el.querySelector('.btn-remove').addEventListener('click', ()=>el.remove());
};
elements.addResourceBtn.addEventListener('click', addCustomResourceInput);
elements.addDonationItemBtn.addEventListener('click', addDonationItemInput);

/***** TABS (Prediction / Compost / Donation) *****/
const tabButtons = document.querySelectorAll('.tab-btn');
const tabContent = {
  prediction: elements.predictionTab,
  waste: elements.wasteTabContent,
  compost: elements.compostTabContent,
  donation: elements.donationTabContent,
};
function showTab(name){
  Object.values(tabContent).forEach(el => { if (el) el.style.display = 'none'; });
  tabButtons.forEach(b=>b.classList.remove('active'));
  const pane = tabContent[name];
  if (pane) pane.style.display = 'block';
  const btn = document.querySelector(`.tab-btn[data-tab="${name}"]`);
  if (btn) btn.classList.add('active');
}
tabButtons.forEach(btn=>{
  btn.addEventListener('click', ()=> showTab(btn.dataset.tab));
});

/***** VALIDATION (unlimited seats) *****/
function validateInputs() {
  let ok = true;

  if (!elements.latitudeInput.value || !elements.longitudeInput.value || !isUKLocation(+elements.latitudeInput.value, +elements.longitudeInput.value)) {
    elements.locationError.textContent = 'Please select a valid UK location';
    elements.locationError.style.display = 'block'; ok = false;
  } else { elements.locationError.style.display = 'none'; }

  if (!elements.dateInput.value || !isValidISODate(elements.dateInput.value)) {
    elements.dateError.textContent = 'Please select a valid date (YYYY-MM-DD)';
    elements.dateError.style.display = 'block'; ok = false;
  } else { elements.dateError.style.display = 'none'; }

  const seatsVal = Number(elements.seatsInput.value);
  if (!Number.isFinite(seatsVal) || seatsVal < 0 || !Number.isInteger(seatsVal)) {
    elements.seatsError.textContent = 'Seats must be a non-negative whole number';
    elements.seatsError.style.display = 'block'; ok = false;
  } else { elements.seatsError.style.display = 'none'; }

  elements.customResourcesContainer.querySelectorAll('.custom-resource-input').forEach(g=>{
    const name = g.querySelector('.custom-resource-name').value.trim();
    const amount = parseFloat(g.querySelector('.custom-resource-amount').value);
    let err = g.querySelector('.error-message'); if (!err){err=document.createElement('span'); err.className='error-message'; g.appendChild(err);}
    err.style.display='none';
    if (name && (!amount || amount<=0)){ err.textContent='Enter a valid amount'; err.style.display='block'; ok=false; }
    else if (amount>0 && !name){ err.textContent='Enter a resource name'; err.style.display='block'; ok=false; }
  });
  return ok;
}
function validateDonationForm() {
  let ok = true;
  const donationItems = elements.donationItemsContainer.querySelectorAll('.donation-item-input');
  elements.donationItemsError.style.display = 'none';
  if (donationItems.length === 0) { elements.donationItemsError.textContent = 'At least one donation item is required'; elements.donationItemsError.style.display = 'block'; ok = false; }
  donationItems.forEach(item => {
    const name = item.querySelector('.donation-item-name').value.trim();
    const qty = parseFloat(item.querySelector('.donation-item-quantity').value);
    const err = item.querySelector('.error-message'); err.style.display='none';
    if (!name && qty > 0){ err.textContent='Item name is required'; err.style.display='block'; ok=false; }
    else if (name && (!qty || qty<=0)){ err.textContent='Valid quantity is required'; err.style.display='block'; ok=false; }
  });
  if (!elements.donationRestaurantName.value.trim()){ elements.donationRestaurantNameError.textContent='Restaurant name is required'; elements.donationRestaurantNameError.style.display='block'; ok=false; } else elements.donationRestaurantNameError.style.display='none';
  if (!elements.donationEmail.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(elements.donationEmail.value)){ elements.donationEmailError.textContent='Valid email is required'; elements.donationEmailError.style.display='block'; ok=false; } else elements.donationEmailError.style.display='none';
  if (!elements.donationMessage.value.trim()){ elements.donationMessageError.textContent='Message is required'; elements.donationMessageError.style.display='block'; ok=false; } else elements.donationMessageError.style.display='none';
  return ok;
}

/***** ACCURACY STORAGE & METRICS (14 days) *****/
function loadActuals(){ try { return JSON.parse(localStorage.getItem('rp_actuals')||'[]'); } catch { return []; } }
function saveActualEntry(date, predicted, actual){
  let arr = loadActuals();
  // keep latest per date (replace if same date exists)
  const idx = arr.findIndex(x => x.date === date);
  const entry = { date, predicted, actual, ts: Date.now() };
  if (idx >= 0) arr[idx] = entry; else arr.push(entry);
  localStorage.setItem('rp_actuals', JSON.stringify(arr));
}
function dateDiffDays(aISO, bISO){
  const a = new Date(`${aISO}T00:00:00`);
  const b = new Date(`${bISO}T00:00:00`);
  return Math.round((a - b) / (1000*60*60*24));
}
function computeAccuracyLastNDays(n=14){
  const today = todayISO();
  const data = loadActuals().filter(x => dateDiffDays(today, x.date) <= (n-1) && dateDiffDays(today, x.date) >= 0);
  const valid = data.filter(d => Number.isFinite(d.actual) && d.actual >= 0 && Number.isFinite(d.predicted) && d.predicted >= 0);
  if (valid.length === 0) return { n:0, mape:null, wape:null, list:[] };

  let mapeSum = 0, wapeNum = 0, wapeDen = 0;
  valid.forEach(({actual, predicted})=>{
    const denom = Math.max(1, actual); // avoid /0
    const absErr = Math.abs(actual - predicted);
    mapeSum += absErr / denom;
    wapeNum += absErr;
    wapeDen += actual;
  });
  const mape = (mapeSum / valid.length) * 100;
  const wape = wapeDen > 0 ? (wapeNum / wapeDen) * 100 : null;

  // Sort by date desc and keep last 5 to preview
  const list = [...valid].sort((a,b)=> (a.date<b.date?1:-1)).slice(0,5).map(x=>{
    const errPct = (Math.abs(x.actual - x.predicted) / Math.max(1, x.actual)) * 100;
    return { ...x, errPct };
  });

  return { n: valid.length, mape, wape, list };
}
function ensureAccuracyCardContainer(){
  let card = document.getElementById('accuracyCard');
  if (card) return card;
  // create in Prediction tab, below history section
  card = document.createElement('div');
  card.id = 'accuracyCard';
  card.style.marginTop = '16px';
  card.style.padding = '12px';
  card.style.border = '1px solid #e5e7eb';
  card.style.borderRadius = '10px';
  card.style.background = '#ffffff';
  card.style.boxShadow = '0 1px 2px rgba(0,0,0,0.04)';
  const parent = elements.predictionTab || elements.resultSection || document.body;
  parent.appendChild(card);
  return card;
}
function fmtPct(x){
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  return `${x.toFixed(1)}%`;
}
function renderAccuracyCard(){
  const card = ensureAccuracyCardContainer();
  const { n, mape, wape, list } = computeAccuracyLastNDays(14);
  const rows = list.map(r=>`
    <tr>
      <td style="padding:6px 8px;">${r.date}</td>
      <td style="padding:6px 8px; text-align:right;">${r.predicted}</td>
      <td style="padding:6px 8px; text-align:right;">${r.actual}</td>
      <td style="padding:6px 8px; text-align:right;">${r.errPct.toFixed(1)}%</td>
    </tr>`).join('');

  card.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
      <h3 style="margin:0; font-size:1.05rem;">📊 Accuracy (Last 14 Days)</h3>
      <div style="opacity:.7; font-size:.9rem;">Samples: ${n}</div>
    </div>
    <div style="display:flex; gap:18px; margin-top:8px; flex-wrap:wrap;">
      <div><strong>MAPE:</strong> ${fmtPct(mape)}</div>
      <div><strong>WAPE:</strong> ${fmtPct(wape)}</div>
    </div>
    <div style="margin-top:8px;">
      <table style="width:100%; border-collapse:collapse;">
        <thead>
          <tr>
            <th style="text-align:left; padding:6px 8px; border-bottom:1px solid #eee;">Date</th>
            <th style="text-align:right; padding:6px 8px; border-bottom:1px solid #eee;">Predicted</th>
            <th style="text-align:right; padding:6px 8px; border-bottom:1px solid #eee;">Actual</th>
            <th style="text-align:right; padding:6px 8px; border-bottom:1px solid #eee;">|Err|%</th>
          </tr>
        </thead>
        <tbody>
          ${rows || `<tr><td colspan="4" style="padding:8px; opacity:.7;">No actuals logged yet. Save actual guests to see accuracy here.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

/***** PREDICTION FLOW *****/
elements.locationSearch.addEventListener('change', async ()=>{
  const q = elements.locationSearch.value.trim();
  if (q) await geocodeLocation(q);
});

elements.predictionForm.addEventListener('submit', async (e)=>{
  e.preventDefault();
  if (!validateInputs()){ showNotification('Please fix input errors', 'error'); return; }

  elements.loader.style.display='block';
  elements.resultSection.style.display='block';

  try {
    const latitude = +elements.latitudeInput.value;
    const longitude = +elements.longitudeInput.value;
    const date = elements.dateInput.value;
    const seats = parseInt(elements.seatsInput.value, 10);

    // adapt seat scale to new info
    updateSeatScaleWith(seats);

    const weatherInfo = await getWeatherSummary(latitude, longitude, date);
    const calInfo = getUKCalendarInfo(date);
    const isHoliday = await fetchHoliday(date);
    const density = estimateDensity(latitude, longitude);
    const locationName = await reverseGeocode(latitude, longitude);

    const expectedGuests = await predictGuests(latitude, longitude, date, seats, weatherInfo.label, isHoliday, calInfo);
    const staffNeeded = Math.max(2, Math.ceil(expectedGuests / 4));
    const donation = Math.max(0, seats - expectedGuests);

    // resource estimates
    const flourKg = expectedGuests * 0.9;
    const oilL = expectedGuests * 0.08;
    const waterL = expectedGuests * 0.45;
    const vegetablesKg = expectedGuests * 0.18;
    const meatKg = expectedGuests * 0.12;
    const beveragesL = expectedGuests * 0.5;
    const tablewareSets = expectedGuests * 1;
    const napkinsUnits = expectedGuests * 2;
    const condimentsKg = expectedGuests * 0.05;

    elements.output.innerHTML = `
      <strong>📍 Location:</strong> ${locationName} (Lat: ${latitude.toFixed(4)}, Lon: ${longitude.toFixed(4)}, Density: ${(density*100).toFixed(0)}%)<br>
      <strong>📅 Date:</strong> ${date}<br>
      <strong>🗓 UK Calendar:</strong> ${calInfo.name}${calInfo.isWeekend ? ' (Weekend)' : ''} • Bank Holiday: ${isHoliday ? 'Yes' : 'No'}<br>
      <strong>🌤 Weather:</strong> ${weatherInfo.label}
        ${weatherInfo.tempMin!=null && weatherInfo.tempMax!=null ? ` • ${weatherInfo.tempMin}–${weatherInfo.tempMax}°C` : ''} 
        ${weatherInfo.precipProb!=null ? ` • ${weatherInfo.precipProb}% precip` : ''} 
        ${weatherInfo.windKph!=null ? ` • wind ${weatherInfo.windKph} km/h` : ''} 
        ${weatherInfo.humidity!=null ? ` • humidity ${weatherInfo.humidity}%` : ''} 
        <span style="opacity:.75">(${weatherInfo.sources.join(' + ')})</span><br>
      <strong>👥 Expected Guests:</strong> ${expectedGuests} (AI + UK calendar boost)<br>
      <strong>👨‍🍳 Staff Needed:</strong> ${staffNeeded}<br>
      <strong>🍞 Flour:</strong> ${flourKg.toFixed(1)} kg •
      <strong>🛢 Oil:</strong> ${oilL.toFixed(1)} L •
      <strong>💧 Water:</strong> ${waterL.toFixed(1)} L •
      <strong>🥕 Vegetables:</strong> ${vegetablesKg.toFixed(1)} kg •
      <strong>🍖 Meat:</strong> ${meatKg.toFixed(1)} kg •
      <strong>🥤 Beverages:</strong> ${beveragesL.toFixed(1)} L •
      <strong>🍽 Tableware:</strong> ${tablewareSets} sets •
      <strong>🧻 Napkins:</strong> ${napkinsUnits} •
      <strong>🥫 Condiments:</strong> ${condimentsKg.toFixed(2)} kg<br>
      <strong>❤️ Food for Donation:</strong> ${donation} portions
      <div class="button-group" style="margin-top:12px;">
        <button type="button" class="btn btn-secondary" id="predictAgainBtn">
          <i class="fas fa-redo"></i> Predict Again
        </button>
      </div>
    `;

    // remember last prediction for accuracy logging
    lastPredResult = { date, predicted: expectedGuests };

    // show relevant tab buttons
    if (elements.wasteTabBtn) elements.wasteTabBtn.style.display = (expectedGuests===0 || seats===0) ? 'inline-block' : 'none';
    if (elements.compostTabBtn) elements.compostTabBtn.style.display = (seats-expectedGuests>0) ? 'inline-block' : 'none';
    if (elements.donationTabBtn) elements.donationTabBtn.style.display = (seats-expectedGuests>0) ? 'inline-block' : 'none';

    // default to prediction pane
    showTab('prediction');

    // learning panel defaults
    elements.learningPanel.style.display = 'block';
    elements.actualGuests.value = '';
    elements.actualGuestsError.style.display = 'none';
    elements.learnWeather.value = weatherInfo.label;
    elements.learnHoliday.checked = !!isHoliday;

    savePrediction({ latitude, longitude, locationName, date, guests: expectedGuests, staff: staffNeeded });
    showNotification('AI prediction generated (unlimited seats + accuracy tracking)!', 'success');

    // refresh accuracy card to show latest state
    renderAccuracyCard();
  } catch (err) {
    console.error('Prediction error:', err.message);
    elements.output.innerHTML = `<span style="color:#ef4444;">❗ Failed to generate prediction: ${err.message}.</span>`;
    showNotification('Failed to generate prediction', 'error');
  } finally {
    elements.loader.style.display='none';
    elements.output.style.display='block';
  }
});

// Predict Again: scroll back to form (keeps inputs)
document.addEventListener('click', (e)=>{
  if (e.target && e.target.id === 'predictAgainBtn') {
    elements.predictionForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(()=> elements.dateInput.focus(), 300);
  }
});

/***** SAVE ACTUALS & LEARN *****/
if (elements.saveActualsBtn) {
  elements.saveActualsBtn.addEventListener('click', async ()=>{
    if (!lastPredictionContext) { showNotification('Make a prediction first.', 'error'); return; }
    const seats = parseInt(elements.seatsInput.value, 10);
    const actual = parseInt(elements.actualGuests.value, 10);
    const serviceDate = elements.dateInput.value;

    if (!Number.isFinite(actual) || actual < 0) {
      elements.actualGuestsError.textContent = 'Enter a non-negative whole number.';
      elements.actualGuestsError.style.display = 'block';
      return;
    }
    elements.actualGuestsError.style.display = 'none';

    // keep seat scale adaptive as you log larger services
    updateSeatScaleWith(seats);

    const weatherStr = elements.learnWeather.value || 'Cloudy';
    const weatherCode = WEATHER_CODE[weatherStr] ?? lastPredictionContext.weatherCode ?? 3;
    const isHoliday = !!elements.learnHoliday.checked;

    const density     = lastPredictionContext.density;
    const dayOfWeek   = lastPredictionContext.dayOfWeek;

    const denomSeats  = Math.max(1, seats);
    const label       = Math.min(actual, denomSeats) / denomSeats;
    const seatsFeat   = seatFeature(seats);

    // store training sample
    const sample = [ density, dayOfWeek/6, isHoliday?1:0, weatherCode/3, seatsFeat, label ];
    customTrainingData.push(sample);
    localStorage.setItem('rp_training_data', JSON.stringify(customTrainingData));

    // predicted for accuracy logging
    let predictedForSave = (lastPredResult && lastPredResult.date === serviceDate)
      ? lastPredResult.predicted
      : null;

    if (predictedForSave === null) {
      // Recompute predicted if no matching last prediction exists
      try {
        const calInfo = getUKCalendarInfo(serviceDate);
        const latitude = +elements.latitudeInput.value;
        const longitude = +elements.longitudeInput.value;
        const weatherInfo = await getWeatherSummary(latitude, longitude, serviceDate);
        predictedForSave = await predictGuests(latitude, longitude, serviceDate, seats, weatherInfo.label, isHoliday, calInfo);
      } catch {
        predictedForSave = Math.floor(seats * 0.65); // conservative fallback
      }
    }

    // save actual entry for accuracy metrics
    saveActualEntry(serviceDate, predictedForSave, actual);

    // retrain and refresh accuracy card
    await trainAIModel(true);
    renderAccuracyCard();

    showNotification('Thanks! Actuals saved. Accuracy updated & model retrained.', 'success');
  });
}

/***** DONATION → RESOURCE MAP (keeps prediction intact) *****/
function getDonationItems() {
  const items = [];
  elements.donationItemsContainer.querySelectorAll('.donation-item-input').forEach(i=>{
    const name = i.querySelector('.donation-item-name').value.trim();
    const quantity = parseFloat(i.querySelector('.donation-item-quantity').value);
    const unit = i.querySelector('.donation-item-unit').value;
    if (name && quantity>0) items.push({ name, quantity, unit });
  });
  return items;
}
function donateNowToResourceMap() {
  if (!validateDonationForm()){ showNotification('Please fix form errors', 'error'); return; }
  const items = getDonationItems();
  const lat = +elements.latitudeInput.value;
  const lng = +elements.longitudeInput.value;
  const name = elements.donationRestaurantName.value.trim();
  const email = elements.donationEmail.value.trim();
  if (!name || !isFinite(lat) || !isFinite(lng)) { showNotification('Missing restaurant name or location', 'error'); return; }

  const resourceText = items.map(i => `${i.quantity} ${i.name}${i.unit==='units'?'':` (${i.unit})`}`).join(' • ');

  let helpers = []; let registeredHelpers = [];
  try { helpers = JSON.parse(localStorage.getItem('helpers') || '[]'); } catch {}
  try { registeredHelpers = JSON.parse(localStorage.getItem('registeredHelpers') || '[]'); } catch {}

  let reg = registeredHelpers.find(h => (h.name||'').toLowerCase() === name.toLowerCase());
  if (!reg) { reg = { name, address: 'Not provided', phone: email || 'N/A', lat, lng, resource: '' }; registeredHelpers.push(reg); }
  reg.lat = lat; reg.lng = lng;

  const idx = helpers.findIndex(h =>
    (h.name||'').toLowerCase() === name.toLowerCase() &&
    typeof h.lat==='number' && typeof h.lng==='number' && nearBy(h.lat, h.lng, lat, lng)
  );
  if (idx >= 0) {
    helpers[idx].resource = mergeResourceStrings(helpers[idx].resource, resourceText);
    helpers[idx].lat = lat; helpers[idx].lng = lng;
    helpers[idx].phone = helpers[idx].phone || email || 'N/A';
  } else {
    helpers.push({ name, address: reg.address || 'Not provided', phone: email || 'N/A', lat, lng, resource: resourceText });
  }
  localStorage.setItem('helpers', JSON.stringify(helpers));
  localStorage.setItem('registeredHelpers', JSON.stringify(registeredHelpers));

  showNotification('Donation posted to Resource Map!', 'success');
  window.open('https://pmt999.github.io/ResourceMap/', '_blank', 'noopener');
}
if (elements.donateNowBtn) { elements.donateNowBtn.addEventListener('click', donateNowToResourceMap); }

/***** HISTORY *****/
function savePrediction(pred) {
  pred.createdDate = todayISO();
  predictionHistory.unshift(pred);
  if (predictionHistory.length > 5) predictionHistory.pop();
  localStorage.setItem('predictionHistory', JSON.stringify(predictionHistory));
  updateHistory();
}
function updateHistory() {
  elements.historyList.innerHTML = '';
  const today = todayISO();
  const todays = predictionHistory.filter(p => p.createdDate === today);
  if (todays.length) {
    elements.historySection.style.display='block';
    todays.forEach(p=>{
      const li=document.createElement('li');
      li.textContent = `📍 Lat: ${p.latitude.toFixed(4)}, Lon: ${p.longitude.toFixed(4)} | 📅 ${p.date} | 👥 ${p.guests} guests | 👨‍🍳 ${p.staff} staff`;
      elements.historyList.appendChild(li);
    });
  } else {
    elements.historySection.style.display='none';
  }
}

/***** INIT *****/
function setTodayDefaultDate() {
  const iso = todayISO();
  if (!elements.dateInput.value) elements.dateInput.value = iso;
}
function init() {
  // disable native popup validation & ensure seat field is unlimited
  if (elements.predictionForm) elements.predictionForm.setAttribute('novalidate', '');
  if (elements.seatsInput) {
    elements.seatsInput.removeAttribute('max');
    elements.seatsInput.setAttribute('min', '0');
    elements.seatsInput.setAttribute('step', '1');
  }

  setTodayDefaultDate();
  initMap();
  updateHistory();
  trainAIModel(); // warm start
  showTab('prediction'); // default pane on load

  // build initial accuracy card
  renderAccuracyCard();
}
document.addEventListener('DOMContentLoaded', init);
