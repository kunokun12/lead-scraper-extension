const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..');
const helperSource = fs.readFileSync(path.join(repoRoot, 'wiza-helpers.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(repoRoot, 'content.js'), 'utf8');

const testScript = `
  (async () => {
    const hooks = globalThis.__WizaScraperTestHooks;
    const messages = [];
    const includedBatches = [];
    const result = {};
    const completionLogs = [];
    const originalConsoleLog = console.log;
    console.log = (...args) => {
      const line = args.map(String).join(' ');
      if (line.includes('[WIZA]') && line.includes('[COMPLETE]')) {
        completionLogs.push(line);
      }
      originalConsoleLog(...args);
    };
    const tags = document.querySelector('[data-tags]');
    const companyInput = tags.querySelector('input');
    const companyScope = hooks.getWizaCompanyFilterScope();
    let returnEmptyBatch = false;
    const bulkButton = document.querySelector('#bulk-search');
    const counter = document.querySelector('#counter');
    const resultsBody = document.querySelector('#results-body');
    const loadControls = document.querySelector('#load-controls');
    const loadMore = document.querySelector('#load-more');

    const renderBatch = (companies, batchNumber) => {
      includedBatches.push(Array.from(companies));
      tags.innerHTML = '';
      tags.appendChild(companyInput);
      const chip = document.createElement('span');
      chip.textContent = companies.join(', ');
      tags.appendChild(chip);
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.setAttribute('data-clear', '');
      clear.textContent = 'Clear';
      clear.style.cssText = 'display:block;width:40px;height:20px;';
      clear.addEventListener('click', () => {
        chip.remove();
        clear.remove();
      });
      tags.parentElement.appendChild(clear);

      resultsBody.innerHTML = '';
      const row = document.createElement('tr');
      row.setAttribute('role', 'row');
      row.setAttribute('data-pc-section', 'bodyrow');
      row.setAttribute('data-p-index', String(batchNumber));
      row.innerHTML = '<td role="cell"></td>'
        + '<td role="cell">Lead ' + batchNumber + '</td>'
        + '<td role="cell">lead' + batchNumber + '@example.com</td>'
        + '<td role="cell">Batch ' + batchNumber + '</td>';
      resultsBody.appendChild(row);
      counter.textContent = 'Viewing 1 of 1 contacts';

      loadControls.appendChild(loadMore);
      loadMore.disabled = false;
      loadMore.textContent = 'Load 1 More';
      loadMore.onclick = () => {
        const extraRow = document.createElement('tr');
        extraRow.setAttribute('role', 'row');
        extraRow.setAttribute('data-pc-section', 'bodyrow');
        extraRow.setAttribute('data-p-index', batchNumber + '-extra');
        extraRow.innerHTML = '<td role="cell"></td>'
          + '<td role="cell">Lead ' + batchNumber + ' Extra</td>'
          + '<td role="cell">lead' + batchNumber + '-extra@example.com</td>'
          + '<td role="cell">Batch ' + batchNumber + '</td>';
        resultsBody.appendChild(extraRow);
        counter.textContent = 'Viewing 2 of 2 contacts';
        loadMore.remove();
      };
    };

    bulkButton.addEventListener('click', () => {
      if (document.querySelector('#bulk-modal')) return;
      const modal = document.createElement('div');
      modal.id = 'bulk-modal';
      modal.innerHTML = '<textarea id="company-textarea" placeholder="Enter Wiza company list"></textarea>'
        + '<button id="include-button" type="button">Include</button>';
      document.body.appendChild(modal);
      modal.querySelector('#include-button').addEventListener('click', () => {
        const companies = modal.querySelector('textarea').value.split('\\n').filter(Boolean);
        modal.remove();
        if (returnEmptyBatch) {
          returnEmptyBatch = false;
          includedBatches.push(Array.from(companies));
          tags.innerHTML = '';
          tags.appendChild(companyInput);
          resultsBody.innerHTML = '';
          loadMore.remove();
          counter.textContent = 'Viewing 0 of 0 contacts';
          return;
        }
        renderBatch(companies, includedBatches.length + 1);
      });
    });

    globalThis.chrome.runtime.sendMessage = message => {
      messages.push(message);
      return Promise.resolve();
    };
    hooks.setWizaTestState({ activeSite: 'wiza', mode: 'save' });
    hooks.setWizaScrapeActive(true);
    hooks.setWizaBatchRun([
      ['first-company.example'],
      ['second-company.example']
    ]);

    await hooks.startWizaBatchScraping();
    result.includedBatches = includedBatches;
    result.scrapedBatches = messages
      .filter(message => message.type === 'scrapedDataBatch')
      .map(message => message.data.map(row => row.Company || row['Column_4_Text'] || ''));
    result.scrapedRows = messages
      .filter(message => message.type === 'scrapedDataBatch')
      .flatMap(message => message.data.map(row => row.Name || ''));
    result.completionLogs = completionLogs.slice();
    result.stopMessages = messages.filter(message => message.type === 'scrapeStopped').length;
    result.finalCounter = counter.textContent;
    result.finalSelection = hooks.getWizaCompanySelectionSnapshot();

    const scrapedMessageCountBeforeEmpty = messages.filter(message => message.type === 'scrapedDataBatch').length;
    returnEmptyBatch = true;
    hooks.setWizaTestState({ activeSite: 'wiza', mode: 'save' });
    hooks.setWizaScrapeActive(true);
    hooks.setWizaBatchRun([['empty-company.example']]);
    await hooks.startWizaBatchScraping();
    result.emptyBatchIncluded = includedBatches[includedBatches.length - 1];
    result.emptyBatchEmittedRows = messages
      .filter(message => message.type === 'scrapedDataBatch')
      .slice(scrapedMessageCountBeforeEmpty)
      .flatMap(message => message.data);

    // The first clear attempt fails, then the control appears during the
    // retry delay. The retry must continue without duplicating the batch.
    companyScope.querySelectorAll('[data-clear]').forEach(element => element.remove());
    tags.innerHTML = '<span>Retry Company</span>';
    tags.appendChild(companyInput);
    hooks.setWizaTestState({ activeSite: 'wiza', mode: 'save' });
    setTimeout(() => {
      const delayedClear = document.createElement('button');
      delayedClear.type = 'button';
      delayedClear.setAttribute('data-clear', '');
      delayedClear.textContent = 'Clear';
      delayedClear.style.cssText = 'display:block;width:40px;height:20px;';
      delayedClear.addEventListener('click', () => {
        tags.querySelector('span')?.remove();
        delayedClear.remove();
      });
      companyScope.appendChild(delayedClear);
    }, 600);
    hooks.setWizaScrapeActive(true);
    result.retry = await hooks.includeWizaCompanyBatchWithRetry(['retry-company.example'], 3, 3);

    // Cancellation must prevent a later batch from starting.
    companyScope.querySelectorAll('[data-clear]').forEach(element => element.remove());
    tags.innerHTML = '<span>Stuck Company</span>';
    tags.appendChild(companyInput);
    hooks.setWizaScrapeActive(true);
    const cancellation = hooks.waitForWizaCompanyClearControl('Stuck Company', 500);
    setTimeout(() => hooks.setWizaScrapeActive(false), 100);
    result.cancellation = await cancellation;
    result.forbiddenWriteMessages = messages.filter(message => [
      'submit',
      'campaignWrite',
      'providerWrite',
      'googleSheetsWrite'
    ].includes(message.type));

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
  globalThis.__WIZA_BATCH_WAIT_TIMEOUT_MS = 2000;
  globalThis.__WIZA_LOAD_BUTTON_WAIT_TIMEOUT_MS = 250;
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

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { font: 14px sans-serif; }
  #company-filter, #bulk-search, #bulk-modal, #results { display:block; }
  #company-filter { width: 400px; min-height: 30px; }
  [data-tags] { display:flex; min-height:24px; }
  input, button, textarea { display:block; width:180px; min-height:20px; }
  #results-body td { min-width:80px; }
</style></head><body>
  <div id="company-filter"><div class="multiselect-wrapper"><div data-tags=""><input aria-placeholder="Search by name or domain"></div></div></div>
  <div id="unrelated-filter"><div data-tags="Other filter"><span>Other filter selection</span></div><button data-clear style="display:block;width:40px;height:20px;">Other clear</button></div>
  <button id="bulk-search" type="button">Bulk Company Search</button>
  <div id="counter">Viewing 0 of 0 contacts</div>
  <table id="results"><thead><tr><th role="columnheader">Select</th><th role="columnheader">Name</th><th role="columnheader">Email</th><th role="columnheader">Company</th></tr></thead><tbody id="results-body"></tbody></table>
  <div id="load-controls"><button id="load-more" type="button" disabled style="display:block;width:160px;height:24px;">Load 100 More</button></div>
  <script>${helperSource}</script>
  <script>${chromeStub}</script>
  <script>${contentSource}</script>
  <script>${testScript}</script>
</body></html>`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiza-batch-flow-'));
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
  '--virtual-time-budget=8000',
  `--user-data-dir=${profilePath}`,
  '--dump-dom',
  `file://${htmlPath}`
], { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 });

const resultMarker = '<pre id="__wiza_test_result">';
const resultStart = output.lastIndexOf(resultMarker);
const resultEnd = output.indexOf('</pre>', resultStart);
const resultText = resultStart >= 0 && resultEnd >= 0
  ? output.slice(resultStart + resultMarker.length, resultEnd)
  : '';
assert.ok(resultText, 'batch flow fixture did not produce a result');
const result = JSON.parse(resultText.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
assert.equal(result.error, undefined, result.error || 'batch flow fixture failed');
assert.deepEqual(result.includedBatches, [
  ['first-company.example'],
  ['second-company.example'],
  ['empty-company.example'],
  ['retry-company.example']
]);
assert.equal(result.scrapedBatches.length, 4);
assert.deepEqual(result.scrapedRows, ['Lead 1', 'Lead 1 Extra', 'Lead 2', 'Lead 2 Extra']);
assert.equal(result.stopMessages, 1);
assert.equal(result.finalCounter, 'Viewing 2 of 2 contacts');
assert.equal(result.finalSelection, 'second-company.example');
assert.equal(result.completionLogs.length, 1);
assert.match(result.completionLogs[0], /\[COMPLETE\].*"reason":"wiza-batches-complete"/);
assert.match(result.completionLogs[0], /"completedBatches":2/);
assert.match(result.completionLogs[0], /"totalRowsScraped":4/);
assert.deepEqual(result.emptyBatchIncluded, ['empty-company.example']);
assert.deepEqual(result.emptyBatchEmittedRows, []);
assert.equal(result.retry.included, true);
assert.equal(result.cancellation.alreadyClear, false);
assert.equal(result.cancellation.button, null);
assert.deepEqual(result.forbiddenWriteMessages, []);

console.log('PASS wiza-batch-flow.test.js: batch 1/2 handoff, selection isolation, scraping, completion, and cancellation');
