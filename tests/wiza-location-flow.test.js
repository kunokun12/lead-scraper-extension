const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..');
const helperSource = fs.readFileSync(path.join(repoRoot, 'wiza-helpers.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(repoRoot, 'content.js'), 'utf8');

function runHeadless(html, budgetMs, prefix) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const htmlPath = path.join(tempRoot, 'fixture.html');
  const profilePath = path.join(tempRoot, 'chrome-profile');
  fs.writeFileSync(htmlPath, html);
  return execFileSync('google-chrome', [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-extensions',
    '--no-first-run',
    '--no-default-browser-check',
    `--virtual-time-budget=${budgetMs}`,
    `--user-data-dir=${profilePath}`,
    '--dump-dom',
    `file://${htmlPath}`
  ], { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
}

function readResult(output) {
  const marker = '<pre id="__wiza_test_result">';
  const start = output.lastIndexOf(marker);
  const end = output.indexOf('</pre>', start);
  const markerText = start >= 0 && end >= 0 ? output.slice(start + marker.length, end) : '';
  const titleMatch = output.match(/<title>RESULT:([\s\S]*?)<\/title>/);
  const resultText = markerText || titleMatch?.[1] || '';
  assert.ok(resultText, `fixture did not produce a result marker; tail=${output.slice(-3000)}`);
  return JSON.parse(resultText
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&'));
}

const contentTestScript = `
  (async () => {
    const hooks = globalThis.__WizaScraperTestHooks;
    const result = { writes: [], buttonClicks: 0, inputEvents: [] };
    const panel = document.querySelector('#location-panel');
    const tags = panel.querySelector('[data-tags]');
    const input = tags.querySelector('input');
    const listbox = panel.querySelector('[role="listbox"]');
    const button = document.querySelector('#location-filter-button');
    const supportedLocations = ['United States', 'Canada', 'Germany', 'Singapore'];
    let singaporeAttempts = 0;

    button.addEventListener('click', () => {
      result.buttonClicks += 1;
      panel.style.display = 'block';
    });
    input.addEventListener('input', () => {
      const value = input.value.trim();
      result.inputEvents.push(value);
      listbox.innerHTML = '';
      if (value.toLowerCase() === 'singapore') {
        singaporeAttempts += 1;
        if (singaporeAttempts === 1) return;
      }
      const match = supportedLocations.find(location => location.toLowerCase() === value.toLowerCase());
      if (!match) return;
      const option = document.createElement('li');
      option.id = 'multiselect-option-' + match.toLowerCase();
      option.setAttribute('role', 'option');
      option.innerHTML = '<label>' + match + '</label>';
      option.addEventListener('click', () => {
        const chip = document.createElement('span');
        chip.textContent = match;
        tags.insertBefore(chip, input.parentElement);
        input.value = '';
        listbox.innerHTML = '';
      });
      listbox.appendChild(option);
    });
    globalThis.chrome.runtime.sendMessage = message => {
      result.writes.push(message.type);
      return Promise.resolve();
    };
    hooks.setWizaTestState({ activeSite: 'wiza', mode: 'save' });
    hooks.setWizaScrapeActive(true);

    result.inputFoundBeforeOpen = Boolean(hooks.getWizaLocationSearchInput());
    result.applied = await hooks.applyWizaLocationFiltersWithRetry('United States, Canada\\nGermany');
    result.selected = Array.from(tags.children)
      .map(child => child.textContent.trim())
      .filter(Boolean);
    result.retry = await hooks.applyWizaLocationFiltersWithRetry(['Singapore']);
    hooks.setWizaScrapeActive(false);
    result.cancellation = await hooks.applyWizaLocationFilters(['Japan']);
    result.forbiddenWrites = result.writes.filter(type => [
      'submit', 'campaignWrite', 'providerWrite', 'googleSheetsWrite'
    ].includes(type));
    document.title = 'RESULT:' + JSON.stringify(result);
    document.body.insertAdjacentHTML('beforeend', '<pre id="__wiza_test_result"></pre>');
    document.getElementById('__wiza_test_result').textContent = JSON.stringify(result);
  })().catch(error => {
    document.body.insertAdjacentHTML('beforeend', '<pre id="__wiza_test_result"></pre>');
    document.getElementById('__wiza_test_result').textContent = JSON.stringify({ error: String(error) });
  });
`;

const contentChromeStub = `
  globalThis.__WIZA_SCRAPER_TEST__ = true;
  globalThis.__WIZA_LOCATION_ACTION_TIMEOUT_MS = 300;
  globalThis.__WIZA_BATCH_ACTION_TIMEOUT_MS = 300;
  globalThis.chrome = {
    storage: {
      local: { get: (_keys, callback) => callback({}) },
      onChanged: { addListener: () => {} }
    },
    runtime: {
      onMessage: { addListener: () => {} },
      sendMessage: () => Promise.resolve()
    }
  };
`;

const contentHtml = `<!doctype html><html><body>
  <div id="location-filter">
    <button id="location-filter-button" type="button"><div><label>Location</label></div></button>
    <div id="location-panel" style="display:none">
      <div class="multiselect-wrapper"><div data-tags>
        <div><input type="text" aria-placeholder="Type to search for locations" role="combobox"></div>
      </div></div>
      <ul role="listbox"></ul>
    </div>
  </div>
  <script>${helperSource}</script>
  <script>${contentChromeStub}</script>
  <script>${contentSource}</script>
  <script>${contentTestScript}</script>
</body></html>`;

const contentResult = readResult(runHeadless(contentHtml, 5000, 'wiza-location-flow-'));
assert.equal(contentResult.error, undefined, contentResult.error || 'location fixture failed');
assert.equal(contentResult.inputFoundBeforeOpen, true);
assert.deepEqual(contentResult.applied, { applied: true, reason: 'selected', selected: 3 });
assert.deepEqual(contentResult.selected, ['United States', 'Canada', 'Germany']);
assert.deepEqual(contentResult.retry, { applied: true, reason: 'selected', selected: 1 });
assert.equal(contentResult.buttonClicks, 1);
assert.deepEqual(contentResult.cancellation, { applied: false, reason: 'cancelled', selected: 0 });
assert.deepEqual(contentResult.forbiddenWrites, []);

const savedWizaResultBody = fs.readFileSync(path.join(repoRoot, 'Wiza with location result.html'), 'utf8')
  .match(/<body[\s\S]*<\/body>/i)?.[0]
  .replace(/<script[\s\S]*?<\/script>/gi, '') || '<body></body>';
const savedFixtureScript = `
  (() => {
    const hooks = globalThis.__WizaScraperTestHooks;
    const input = hooks.getWizaLocationSearchInput();
    const option = hooks.findWizaLocationOption('United States', input);
    document.body.insertAdjacentHTML('beforeend', '<pre id="__wiza_test_result"></pre>');
    document.getElementById('__wiza_test_result').textContent = JSON.stringify({
      button: hooks.getWizaLocationFilterButton()?.textContent.trim() || '',
      inputFound: Boolean(input),
      optionId: option?.id || null,
      optionLabel: option?.querySelector('label')?.textContent.trim() || null
    });
  })();
`;
const savedFixtureHtml = `<!doctype html><html>${savedWizaResultBody}
  <script>${contentChromeStub}</script>
  <script>${helperSource}</script>
  <script>${contentSource}</script>
  <script>${savedFixtureScript}</script>
</html>`;
const savedFixtureResult = readResult(runHeadless(savedFixtureHtml, 10000, 'wiza-saved-result-'));
assert.match(savedFixtureResult.button, /Location/);
assert.equal(savedFixtureResult.inputFound, true);
assert.equal(savedFixtureResult.optionId, 'multiselect-option-united states');
assert.equal(savedFixtureResult.optionLabel, 'United States');

const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
const indexSource = fs.readFileSync(path.join(repoRoot, 'index.js'), 'utf8');
assert.match(indexHtml, /id="wizaMiscField"/);
assert.match(indexHtml, /id="wizaLocationList"/);
assert.match(indexHtml, /id="wizaLocationInputStartButton"/);
assert.match(indexHtml, /id="miscTabButton"/);
assert.match(indexHtml, /<textarea[^>]*id="wizaLocationList"/);
assert.match(indexSource, /action: 'inputWizaLocations'/);
assert.doesNotMatch(indexSource, /action: 'startScraping'[\s\S]{0,800}wizaLocationList:/);
assert.match(indexSource, /wizaMiscField\.hidden = !wiza/);

console.log('PASS wiza-location-flow.test.js: comma/newline parsing, hidden-filter opening, exact option selection, retry, cancellation, and write-safety');
