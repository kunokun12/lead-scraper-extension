const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..');
const pageSource = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8')
  .replace('<script src="index.js"></script>', '');
const indexSource = fs.readFileSync(path.join(repoRoot, 'index.js'), 'utf8');

const chromeStub = `
  globalThis.__popupState = { storageSets: [], messages: [], startMessage: null, locationMessage: null };
  globalThis.chrome = {
    storage: {
      local: {
        get: (_keys, callback) => callback({
          runModePreference: 'save',
          lastWizaLocationList: ''
        }),
        set: value => { globalThis.__popupState.storageSets.push(value); return Promise.resolve(); }
      }
    },
    tabs: {
      query: () => Promise.resolve([{ id: 77, url: 'https://wiza.co/app', title: 'Wiza' }]),
      get: () => Promise.resolve({ id: 77, url: 'https://wiza.co/app', title: 'Wiza' }),
      sendMessage: (_tabId, message) => {
        globalThis.__popupState.messages.push(message);
        if (message.action === 'ping') return Promise.resolve({ ok: true });
        if (message.action === 'startScraping') {
          globalThis.__popupState.startMessage = message;
          return Promise.resolve({ ok: true, started: true });
        }
        if (message.action === 'inputWizaLocations') {
          globalThis.__popupState.locationMessage = message;
          return Promise.resolve({ ok: true, applied: true, selected: 2, reason: 'selected' });
        }
        return Promise.resolve({ ok: true });
      },
      getZoom: () => Promise.resolve(1),
      setZoom: () => Promise.resolve()
    },
    scripting: { executeScript: () => Promise.resolve(), insertCSS: () => Promise.resolve() },
    runtime: { onMessage: { addListener: () => {} } }
  };
  globalThis.alert = message => { globalThis.__popupState.alert = String(message); };
`;

const testScript = `
  setTimeout(() => {
    const locationField = document.getElementById('wizaMiscField');
    const locationInput = document.getElementById('wizaLocationList');
    const cidInput = document.getElementById('cidInput');
    const miscTabButton = document.getElementById('miscTabButton');
    const mainTabButton = document.getElementById('mainTabButton');
    const locationStartButton = document.getElementById('wizaLocationInputStartButton');
    miscTabButton.click();
    const miscTabOpened = miscTabButton.getAttribute('aria-selected') === 'true';
    const locationVisibleBeforeStart = !locationInput.hidden;
    locationInput.value = 'United States, Canada';
    locationInput.dispatchEvent(new Event('change', { bubbles: true }));
    locationStartButton.click();
    setTimeout(() => {
      mainTabButton.click();
      cidInput.value = 'TEST-CID';
      document.getElementById('startBtn').click();
    }, 700);
    setTimeout(() => {
      const forbidden = globalThis.__popupState.messages.filter(message => [
        'submit', 'campaignWrite', 'providerWrite', 'googleSheetsWrite'
      ].includes(message.type));
      document.body.insertAdjacentHTML('beforeend', '<pre id="__popup_test_result"></pre>');
      document.getElementById('__popup_test_result').textContent = JSON.stringify({
        miscVisible: !locationField.hidden,
        miscTabVisible: !miscTabButton.hidden,
        miscTabOpened,
        locationVisibleBeforeStart,
        locationEnabled: !locationInput.disabled,
        locationValue: locationInput.value,
        locationMessage: globalThis.__popupState.locationMessage,
        startMessage: globalThis.__popupState.startMessage,
        locationStatus: document.getElementById('wizaLocationInputStatus').textContent,
        storageSets: globalThis.__popupState.storageSets,
        forbidden,
        alert: globalThis.__popupState.alert || null
      });
    }, 1400);
  }, 250);
`;

const html = pageSource.replace('</body>', `<script>${chromeStub}</script><script>${indexSource}</script><script>${testScript}</script></body>`);
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiza-popup-flow-'));
const htmlPath = path.join(tempRoot, 'popup.html');
const profilePath = path.join(tempRoot, 'chrome-profile');
fs.writeFileSync(htmlPath, html);
const output = execFileSync('google-chrome', [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--disable-extensions',
  '--no-first-run',
  '--no-default-browser-check',
  '--virtual-time-budget=4000',
  `--user-data-dir=${profilePath}`,
  '--dump-dom',
  `file://${htmlPath}`
], { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 });

const marker = '<pre id="__popup_test_result">';
const start = output.lastIndexOf(marker);
const end = output.indexOf('</pre>', start);
assert.ok(start >= 0 && end >= 0, `popup fixture did not produce a result; tail=${output.slice(-3000)}`);
const result = JSON.parse(output.slice(start + marker.length, end));
assert.equal(result.alert, null);
assert.equal(result.miscVisible, true);
assert.equal(result.locationEnabled, true);
assert.equal(result.miscTabVisible, true);
assert.equal(result.miscTabOpened, true);
assert.equal(result.locationVisibleBeforeStart, true);
assert.equal(result.locationMessage.wizaLocationList, 'United States, Canada');
assert.equal(result.locationValue, 'United States, Canada');
assert.ok(result.startMessage);
assert.equal(Object.hasOwn(result.startMessage, 'wizaLocationList'), false);
assert.match(result.locationStatus, /Inputted 2 locations into Wiza/);
assert.ok(result.storageSets.some(value => value.lastWizaLocationList === 'United States, Canada'));
assert.deepEqual(result.forbidden, []);

console.log('PASS wiza-popup-flow.test.js: Wiza-only Misc tab, visible location input, input-only button action, and write-safety');
