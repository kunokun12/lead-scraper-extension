const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..');
const fixturePath = path.join(repoRoot, 'Wiza Bulk Company Window.html');
const fixture = fs.readFileSync(fixturePath, 'utf8');
const body = fixture.match(/<body[\s\S]*<\/body>/i)?.[0]
  ?.replace(/<script[\s\S]*?<\/script>/gi, '') || '<body></body>';
const helperSource = fs.readFileSync(path.join(repoRoot, 'wiza-helpers.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(repoRoot, 'content.js'), 'utf8');

const testScript = `
  (async () => {
    const hooks = globalThis.__WizaScraperTestHooks;
    const result = {};
    const input = hooks.getWizaCompanySearchInput();
    const scope = hooks.getWizaCompanyFilterScope();
    const tags = scope?.querySelector('[data-tags]');

    // Reproduce Wiza's neighboring-filter controls. They must not change the
    // company filter snapshot or clear-button lookup.
    const unrelated = document.createElement('div');
    unrelated.innerHTML = '<div data-tags>Other filter selection</div><button data-clear style="display:block;width:20px;height:20px;">Other clear</button>';
    scope?.parentElement?.appendChild(unrelated);

    result.inputFound = Boolean(input);
    result.scopeFound = Boolean(scope);
    result.scopeIsNearestMultiselect = Boolean(input && scope === input.closest('[data-tags]')?.parentElement);
    result.initialSnapshot = hooks.getWizaCompanySelectionSnapshot();
    result.initialClearButton = Boolean(hooks.getWizaClearCompanyButton());

    hooks.setWizaScrapeActive(true);
    result.emptySelection = await hooks.clearWizaCompanySelection();

    const addSelectedChip = label => {
      const chip = document.createElement('span');
      chip.textContent = label;
      tags.insertBefore(chip, tags.firstChild);
      return chip;
    };
    const addClearButton = onClick => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('data-clear', '');
      button.textContent = 'Clear';
      button.style.cssText = 'display:block;width:40px;height:20px;';
      button.addEventListener('click', onClick);
      scope.appendChild(button);
      return button;
    };

    let chip = addSelectedChip('Acme Corp');
    result.selectedSnapshot = hooks.getWizaCompanySelectionSnapshot();
    const clearButton = addClearButton(() => chip.remove());
    result.selectedClearButton = Boolean(hooks.getWizaClearCompanyButton());
    result.clearSelected = await hooks.clearWizaCompanySelection();
    result.afterClearSnapshot = hooks.getWizaCompanySelectionSnapshot();
    clearButton.remove();

    chip = addSelectedChip('Delayed Corp');
    let delayedClearButton;
    setTimeout(() => {
      delayedClearButton = addClearButton(() => chip.remove());
    }, 150);
    result.delayedClear = await hooks.clearWizaCompanySelection();
    result.afterDelayedClearSnapshot = hooks.getWizaCompanySelectionSnapshot();
    delayedClearButton?.remove();

    chip = addSelectedChip('Stuck Corp');
    result.persistentMissingClear = await hooks.waitForWizaCompanyClearControl('Stuck Corp', 350);
    chip.remove();
    hooks.setWizaScrapeActive(false);

    document.body.insertAdjacentHTML('beforeend', '<pre id="__wiza_test_result"></pre>');
    document.getElementById('__wiza_test_result').textContent = JSON.stringify(result);
  })().catch(error => {
    document.body.insertAdjacentHTML('beforeend', '<pre id="__wiza_test_result"></pre>');
    document.getElementById('__wiza_test_result').textContent = JSON.stringify({ error: String(error) });
  });
`;

const chromeStub = `
  globalThis.__WIZA_SCRAPER_TEST__ = true;
  globalThis.__WIZA_BATCH_ACTION_TIMEOUT_MS = 500;
  globalThis.chrome = Object.assign(globalThis.chrome || {}, {
    storage: {
      local: { get: (_keys, callback) => callback({}) },
      onChanged: { addListener: () => {} }
    },
    runtime: {
      onMessage: { addListener: () => {} },
      sendMessage: () => Promise.resolve()
    }
  });
`;

const html = `<!doctype html><html><head><meta charset="utf-8"></head>${body}
<script>${helperSource}</script>
<script>${chromeStub}</script>
<script>${contentSource}</script>
<script>${testScript}</script>
</html>`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiza-dom-fixture-'));
const htmlPath = path.join(tempRoot, 'fixture.html');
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
  '--virtual-time-budget=3000',
  `--user-data-dir=${profilePath}`,
  '--dump-dom',
  `file://${htmlPath}`
], { encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024 });

const resultMarker = '<pre id="__wiza_test_result">';
const resultStart = output.lastIndexOf(resultMarker);
const resultEnd = output.indexOf('</pre>', resultStart);
const resultText = resultStart >= 0 && resultEnd >= 0
  ? output.slice(resultStart + resultMarker.length, resultEnd)
  : '';
assert.ok(resultText, 'headless fixture did not produce a result');
const result = JSON.parse(resultText.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
assert.equal(result.error, undefined, result.error || 'fixture script failed');
assert.equal(result.inputFound, true);
assert.equal(result.scopeFound, true);
assert.equal(result.scopeIsNearestMultiselect, true);
assert.equal(result.initialSnapshot, '');
assert.equal(result.initialClearButton, false);
assert.deepEqual(result.emptySelection, { cleared: true, reason: 'already-clear' });
assert.equal(result.selectedSnapshot, 'Acme Corp');
assert.equal(result.selectedClearButton, true);
assert.deepEqual(result.clearSelected, { cleared: true, reason: 'cleared' });
assert.equal(result.afterClearSnapshot, '');
assert.deepEqual(result.delayedClear, { cleared: true, reason: 'cleared' });
assert.equal(result.afterDelayedClearSnapshot, '');
assert.equal(result.persistentMissingClear.alreadyClear, false);
assert.equal(result.persistentMissingClear.button, null);

console.log('PASS wiza-dom-fixture.test.js: isolated multiselect scope, empty first batch, delayed clear, and persistent failure behavior');
