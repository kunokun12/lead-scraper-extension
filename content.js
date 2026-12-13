let nextButtonSelector = '';
let isScrapingActive = false;
let isScrapeLoopRunning = false;
let stopAndExcludeRequested = false;
let stopAndExcludeInFlight = false;
let currentPage = 1;
let maxPages = 1;
let lastHoveredElement = null;
let scrapedRowIds = new Set();
let collectedWebsites = new Set();
let scrapeIteration = 1;
const REALTIME_SERVER_ROOT = 'http://127.0.0.1:5055';
let scrapeMode = 'realtime';
let currentCid = '';
let realtimeErrorNotified = false;
const MAX_ITERATIONS = Infinity; // Allow infinite iterations until stopped
// const MAX_ROWS_LIMIT = 2000; // Maximum number of rows to scrape before stopping - REMOVED
let totalRowsScraped = 0; // Track total rows scraped across all iterations
const DEFAULT_AUTO_EXCLUDE_LIMIT = 150;
let autoExcludeEnabled = true;
let autoExcludeLimit = DEFAULT_AUTO_EXCLUDE_LIMIT;
let companyLeadCounts = new Map();
let companyWebsitesByCompany = new Map();
const REALTIME_REQUEST_TIMEOUT_MS = 6000;
const REALTIME_RETRY_DELAY_MS = 4000;
const REALTIME_MAX_BATCH_SIZE = 250;
const HOT_PATH_DEBUG = false;
const realtimeQueue = [];
let realtimeFlushInFlight = false;
let realtimeRetryHandle = null;
let scrapeStopReason = 'not-started';
let columnNameOverrides = {};
let securityChallengeObserver = null;
let securityChallengeNotified = false;
let activeScrapeSite = 'apollo';
let wizaLoadSize = 100;
let wizaSessionId = '';
let wizaBatchRun = null;
let wizaBatchNumber = 0;
let wizaLocationInputInFlight = false;
const WIZA_BATCH_WAIT_TIMEOUT_MS = Number(globalThis.__WIZA_BATCH_WAIT_TIMEOUT_MS) || 30000;
const WIZA_BATCH_ACTION_TIMEOUT_MS = Number(globalThis.__WIZA_BATCH_ACTION_TIMEOUT_MS) || 10000;
const WIZA_LOAD_BUTTON_WAIT_TIMEOUT_MS = Number(globalThis.__WIZA_LOAD_BUTTON_WAIT_TIMEOUT_MS) || 5000;
const WIZA_BATCH_RETRY_LIMIT = 3;
const WIZA_LOCATION_ACTION_TIMEOUT_MS = Number(globalThis.__WIZA_LOCATION_ACTION_TIMEOUT_MS) || 5000;
const WIZA_LOCATION_RETRY_LIMIT = 3;
// Apollo's zp_* classes are generated and change between deployments. Use the
// stable accessibility attributes exposed by the table instead.
const APOLLO_ROW_SELECTOR = '[role="row"][aria-rowindex]';
const APOLLO_CELL_SELECTOR = '[role="gridcell"]';
const APOLLO_PAGE_COMBOBOX_SELECTOR = '[role="combobox"][aria-label="Current page"]';
const APOLLO_PAGE_VALUE_SELECTOR = `${APOLLO_PAGE_COMBOBOX_SELECTOR} [data-input-box-main]`;
const APOLLO_PAGE_SELECT_SELECTOR = 'select[aria-label="Current page"]';
const APOLLO_TABLE_CONTENT_SELECTOR = '[data-interaction-boundary="Table Content"]';
const APOLLO_COMPANY_COLUMN_ID = 'contact.account';
const APOLLO_COMPANY_KEYWORDS_COLUMN_ID = 'account.keywords';
const SEAMLESS_ROW_SELECTOR = 'div[class*="TableBodyRow__TBodyTr"]';
const SEAMLESS_CELL_SELECTOR = 'div[class*="common__Td"]';
const SEAMLESS_HEADER_ROW_SELECTOR = 'div[class*="TableHeader__THead"] > div';
const SEAMLESS_HEADER_CELL_SELECTOR = 'div[class*="common__Th"]';
const SEAMLESS_NEXT_BUTTON_SELECTOR = 'button.tablescraper-next-button';
const SEAMLESS_PAGINATION_BUTTON_SELECTOR = 'div[class*="DataTablePagination"] button';
const SEAMLESS_SCROLL_CONTAINER_SELECTOR = 'div[class*="DataTable__ScrollContainer"]';
const WIZA_ROW_SELECTOR = 'tr[role="row"][data-pc-section="bodyrow"]';
const WIZA_HEADER_SELECTOR = 'thead th[role="columnheader"]';
const WIZA_SCROLL_CONTAINER_SELECTOR = '[data-pc-name="virtualscroller"], .p-virtualscroller, .p-datatable-table-container, [data-pc-section="tablecontainer"]';
const WIZA_LOAD_SIZE_OPTIONS = [25, 50, 75, 100];
const companyKeywordsByCompany = new Map();
const apolloColumnIndexCache = new Map();

// Persist user column overrides so realtime payload matches popup display
chrome.storage?.local?.get(['columnNames'], result => {
  if (result && result.columnNames && typeof result.columnNames === 'object') {
    columnNameOverrides = result.columnNames;
  }
});

chrome.storage?.onChanged?.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes?.columnNames) {
    return;
  }
  const overrides = changes.columnNames.newValue;
  if (overrides && typeof overrides === 'object') {
    columnNameOverrides = overrides;
  } else {
    columnNameOverrides = {};
  }
});

const SOCIAL_DOMAINS = ['facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com', 'tiktok.com'];
const APOLLO_PERSON_REGEX = /^https:\/\/app\.apollo\.io\/#\/people\//i;
const APOLLO_COMPANY_REGEX = /^https:\/\/app\.apollo\.io\/#\/organizations\//i;
const APOLLO_ACCOUNT_REGEX = /^https:\/\/app\.apollo\.io\/#\/accounts\//i;
const LINKEDIN_PROFILE_REGEX = /^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/in\//i;
const LINKEDIN_COMPANY_REGEX = /^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/(?:company|school|showcase)\//i;

function normalizeUrl(rawUrl) {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    parsed.search = '';
    let normalized = parsed.href;
    if (normalized.endsWith('/')) {
      normalized = normalized.slice(0, -1);
    }
    return normalized;
  } catch (error) {
    return trimmed;
  }
}

function getHostFromUrl(urlString) {
  try {
    const hostname = new URL(urlString).hostname.toLowerCase();
    return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
  } catch (error) {
    return '';
  }
}

function hostMatchesDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function isSeamlessSearchPage() {
  try {
    const url = new URL(window.location.href);
    return hostMatchesDomain(url.hostname.toLowerCase(), 'seamless.ai')
      && /^\/search\/contacts(?:\/|$)/i.test(url.pathname);
  } catch (error) {
    return false;
  }
}

function isWizaAppPage() {
  return Boolean(globalThis.WizaScraperHelpers?.isWizaUrl?.(window.location.href));
}

function getCurrentScrapeSite() {
  if (isWizaAppPage()) {
    return 'wiza';
  }
  return isSeamlessSearchPage() ? 'seamless' : 'apollo';
}

function isSeamlessScrape() {
  return activeScrapeSite === 'seamless';
}

function isWizaScrape() {
  return activeScrapeSite === 'wiza';
}

function isSocialHost(host) {
  if (!host) return false;
  return SOCIAL_DOMAINS.some(domain => hostMatchesDomain(host, domain));
}

function collectUrlsFromElement(element) {
  const urls = [];
  const anchorTags = element.getElementsByTagName('a');
  Array.from(anchorTags).forEach(anchor => {
    if (anchor.href) {
      urls.push(anchor.href.trim());
    }
  });

  const textContent = element.textContent || '';
  const urlRegex = /(https?:\/\/[^\s,]+)/gi;
  let match;
  while ((match = urlRegex.exec(textContent)) !== null) {
    urls.push(match[0].trim());
  }

  return urls;
}

function classifyUrls(urlCandidates) {
    const classification = {
        apolloPeople: [],
        apolloCompany: [],
        linkedinPeople: [],
    linkedinCompany: [],
    social: [],
    websites: [],
    uncategorized: []
  };

  const seen = new Set();

  urlCandidates.forEach(candidate => {
    const trimmed = candidate ? candidate.trim() : '';
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
      return;
    }

    const normalized = normalizeUrl(trimmed);
    if (!normalized) {
      return;
    }

    const normalizedLower = normalized.toLowerCase();
    if (seen.has(normalizedLower)) {
      return;
    }
    seen.add(normalizedLower);

    const rawLower = trimmed.toLowerCase();

    if (APOLLO_PERSON_REGEX.test(rawLower) || APOLLO_PERSON_REGEX.test(normalizedLower)) {
      classification.apolloPeople.push(trimmed);
      return;
    }

    if (APOLLO_COMPANY_REGEX.test(rawLower)
      || APOLLO_COMPANY_REGEX.test(normalizedLower)
      || APOLLO_ACCOUNT_REGEX.test(rawLower)
      || APOLLO_ACCOUNT_REGEX.test(normalizedLower)) {
      classification.apolloCompany.push(trimmed);
      return;
    }

    if (LINKEDIN_PROFILE_REGEX.test(rawLower)) {
      classification.linkedinPeople.push(trimmed);
      return;
    }

    if (LINKEDIN_COMPANY_REGEX.test(rawLower)) {
      classification.linkedinCompany.push(trimmed);
      return;
    }

    const host = getHostFromUrl(normalized);
    if (isSocialHost(host)) {
      classification.social.push(trimmed);
      return;
    }

    if (host === 'app.apollo.io') {
      classification.apolloCompany.push(trimmed);
      return;
    }

    if (host) {
      classification.websites.push(trimmed);
    } else {
      classification.uncategorized.push(trimmed);
    }
  });

    return classification;
}

function getRealtimeColumnName(sourceKey) {
  if (!sourceKey) {
    return sourceKey;
  }
  const override = columnNameOverrides?.[sourceKey];
  if (typeof override === 'string') {
    const trimmed = override.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return sourceKey;
}

function mapRowKeysForRealtime(row) {
  const mapped = {};
  const usedKeys = new Set();
  if (!row || typeof row !== 'object') {
    return mapped;
  }

  Object.entries(row).forEach(([key, value]) => {
    let targetKey = getRealtimeColumnName(key);
    if (usedKeys.has(targetKey)) {
      let suffix = 2;
      let candidate = `${targetKey} (${suffix})`;
      while (usedKeys.has(candidate)) {
        suffix += 1;
        candidate = `${targetKey} (${suffix})`;
      }
      console.warn(`Duplicate realtime column name detected for '${targetKey}'. Renaming to '${candidate}'.`);
      targetKey = candidate;
    }
    usedKeys.add(targetKey);
    mapped[targetKey] = value;
  });

  return mapped;
}

function collectWebsitesForExcludes(rowData) {
  const websites = rowData?.Website;
  if (!websites) {
    return;
  }

  websites
    .split(', ')
    .map(url => url.trim())
    .filter(Boolean)
    .forEach(url => collectedWebsites.add(url));
}

function collectCompanyWebsiteForExcludes(rowData, companyKey) {
  if (!companyKey || !rowData?.Website) {
    return;
  }

  if (!companyWebsitesByCompany.has(companyKey)) {
    companyWebsitesByCompany.set(companyKey, new Set());
  }

  rowData.Website
    .split(', ')
    .map(url => url.trim())
    .filter(Boolean)
    .forEach(url => companyWebsitesByCompany.get(companyKey).add(url));
}

function getCompanyIdentity(rowData) {
  const companyUrl = normalizeUrl(rowData?.Apollo_Company_URL || '').toLowerCase();
  if (companyUrl) {
    return `url:${companyUrl}`;
  }

  const companyName = String(rowData?.Company || '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return companyName ? `name:${companyName}` : '';
}

function countLeadForCompany(rowData) {
  const companyKey = getCompanyIdentity(rowData);
  if (!companyKey) {
    return { companyKey: '', count: 0 };
  }

  const count = (companyLeadCounts.get(companyKey) || 0) + 1;
  companyLeadCounts.set(companyKey, count);
  return { companyKey, count };
}

function dispatchRealtimeBatch(cid, rows) {
    if (!cid || !rows || !rows.length) {
        return;
    }
    realtimeQueue.push({ cid, rows });
    if (!realtimeFlushInFlight) {
        queueMicrotask(flushRealtimeQueue);
    }
}

async function flushRealtimeQueue() {
    if (realtimeFlushInFlight || realtimeQueue.length === 0) {
        return;
    }

    const { cid } = realtimeQueue[0];
    const batch = [];
    while (realtimeQueue.length && realtimeQueue[0].cid === cid && batch.length < REALTIME_MAX_BATCH_SIZE) {
        const entry = realtimeQueue.shift();
        batch.push(...entry.rows);
    }

    realtimeFlushInFlight = true;
    try {
        await sendRealtimePayload(cid, batch);
        realtimeErrorNotified = false;
        if (realtimeRetryHandle) {
            clearTimeout(realtimeRetryHandle);
            realtimeRetryHandle = null;
        }
        realtimeFlushInFlight = false;
        if (realtimeQueue.length) {
            queueMicrotask(flushRealtimeQueue);
        }
    } catch (error) {
        realtimeQueue.unshift({ cid, rows: batch });
        realtimeFlushInFlight = false;
        reportRealtimeError(error);
        if (!realtimeRetryHandle) {
            realtimeRetryHandle = setTimeout(() => {
                realtimeRetryHandle = null;
                flushRealtimeQueue();
            }, REALTIME_RETRY_DELAY_MS);
        }
    }
}

async function sendRealtimePayload(cid, rows) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REALTIME_REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(`${REALTIME_SERVER_ROOT}/rows`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cid, rows }),
            cache: 'no-store',
            signal: controller.signal,
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
    } finally {
        clearTimeout(timeoutId);
    }
}

function reportRealtimeError(error) {
    console.error('Failed to stream realtime rows:', error);
    if (realtimeErrorNotified) {
        return;
    }
    try {
        chrome.runtime.sendMessage({
            type: 'error',
            message: `Realtime server error: ${error?.message || error}`,
        });
    } catch (messagingError) {
        console.warn('Unable to notify popup about realtime error:', messagingError);
    }
    realtimeErrorNotified = true;
}

// Detect Apollo "Access Denied" block and show warning
function getNodeByXPath(xpath) {
  try {
    return document.evaluate(xpath, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
  } catch (e) {
    console.log('XPath evaluation failed:', e);
    return null;
  }
}

function isAccessDeniedPresent() {
  // Per request, check this exact XPath
  const blockXpath = '/html/body/div[18]/div[2]/div/div';
  const node = getNodeByXPath(blockXpath);
  if (!node) return false;
  const text = (node.textContent || '').toLowerCase();
  return text.includes('access denied');
}

function isElementVisible(element) {
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  const style = window.getComputedStyle(element);
  if (!style) {
    return false;
  }
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  const opacity = parseFloat(style.opacity || '1');
  if (!Number.isNaN(opacity) && opacity <= 0) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function findExcludeTextArea() {
  const textareas = Array.from(document.querySelectorAll('textarea'));

  const matchesExcludeField = textarea => {
    const label = textarea.getAttribute('label') || textarea.getAttribute('aria-label') || '';
    if (/exclude\s+list\s+of\s+companies/i.test(label)) {
      return true;
    }

    const textareaId = textarea.getAttribute('id');
    if (!textareaId) {
      return false;
    }

    const associatedLabel = document.querySelector(`label[for="${CSS.escape(textareaId)}"]`);
    return /exclude\s+list\s+of\s+companies/i.test(associatedLabel?.textContent || '');
  };

  return textareas.find(textarea => isElementVisible(textarea) && matchesExcludeField(textarea))
    || textareas.find(matchesExcludeField)
    || null;
}

function isSecurityChallengeActive() {
  // Cloudflare security challenges render elements whose ids begin with "securityChallenge".
  const candidates = Array.from(document.querySelectorAll('[id]')).filter(el => {
    const id = typeof el.id === 'string' ? el.id.trim() : '';
    if (!id) {
      return false;
    }
    return /^securitychallenge(?:[_-]|$)/i.test(id);
  });
  if (!candidates.length) {
    return false;
  }
  return candidates.some(isElementVisible);
}

function stopSecurityChallengeObserver() {
  if (securityChallengeObserver) {
    securityChallengeObserver.disconnect();
    securityChallengeObserver = null;
  }
}

function startSecurityChallengeObserver() {
  // Monitor DOM mutations so we can stop scraping as soon as a challenge appears mid-run.
  if (securityChallengeObserver) {
    if (isSecurityChallengeActive()) {
      handleSecurityChallengeDetected();
    }
    return;
  }

  if (typeof MutationObserver !== 'function') {
    if (isSecurityChallengeActive()) {
      handleSecurityChallengeDetected();
    }
    return;
  }

  const target = document.body || document.documentElement;
  if (!target) {
    return;
  }

  securityChallengeObserver = new MutationObserver(() => {
    if (!isScrapingActive) {
      return;
    }
    if (isSecurityChallengeActive()) {
      handleSecurityChallengeDetected();
    }
  });

  securityChallengeObserver.observe(target, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['id', 'class', 'style', 'hidden']
  });

  if (isSecurityChallengeActive()) {
    handleSecurityChallengeDetected();
  }
}

function handleSecurityChallengeDetected() {
  // Centralized exit path when Apollo shows a security challenge.
  if (securityChallengeNotified) {
    if (isScrapingActive) {
      scrapeStopReason = 'security-challenge';
      isScrapingActive = false;
      cleanupMemory({ resetSecurityChallengeState: false });
    }
    return;
  }

  const msg = 'Security challenge detected on page. Scraping has been stopped until you resolve it manually.';
  console.warn(msg);

  securityChallengeNotified = true;
  showScrapingStoppedWarning(msg);
  try {
    const result = chrome.runtime.sendMessage({ type: 'error', message: msg });
    if (result && typeof result.catch === 'function') {
      result.catch(error => {
        console.warn('Unable to notify popup about security challenge:', error);
      });
    }
  } catch (error) {
    console.warn('Unable to notify popup about security challenge:', error);
  }

  if (isScrapingActive) {
    scrapeStopReason = 'security-challenge';
    isScrapingActive = false;
  }

  cleanupMemory({ resetSecurityChallengeState: false });
}

function showScrapingStoppedWarning(message) {
  const existing = document.getElementById('ids-scrape-warning');
  if (existing) return; // do not duplicate
  
  const overlay = document.createElement('div');
  overlay.id = 'ids-scrape-warning';
  overlay.style.position = 'fixed';
  overlay.style.inset = '0';
  overlay.style.background = 'rgba(0,0,0,0.45)';
  overlay.style.zIndex = '2147483647';
  overlay.style.display = 'flex';
  overlay.style.alignItems = 'center';
  overlay.style.justifyContent = 'center';

  const panel = document.createElement('div');
  panel.style.maxWidth = '680px';
  panel.style.width = '90%';
  panel.style.background = '#fff';
  panel.style.border = '2px solid #f5c2c7';
  panel.style.boxShadow = '0 10px 30px rgba(0,0,0,0.25)';
  panel.style.borderRadius = '10px';
  panel.style.fontFamily = 'system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Noto Sans, Arial, "Apple Color Emoji", "Segoe UI Emoji"';
  panel.style.color = '#1f2937';

  panel.innerHTML = `
    <div style="display:flex; gap:16px; padding:18px 20px; align-items:flex-start;">
      <div style="flex:0 0 auto; width:32px; height:32px; border-radius:50%; background:#f8d7da; color:#842029; display:flex; align-items:center; justify-content:center; font-weight:700;">!</div>
      <div style="flex:1 1 auto;">
        <div style="font-size:18px; font-weight:700; margin-bottom:6px; color:#842029;">Scraping Stopped</div>
        <div style="font-size:14px; line-height:1.4; white-space:pre-wrap;">${message}</div>
      </div>
    </div>
    <div style="display:flex; justify-content:flex-end; padding:0 20px 16px 20px; gap:10px;">
      <button id="ids-scrape-warning-close" style="appearance:none; border:1px solid #d1d5db; background:#fff; color:#111827; border-radius:6px; padding:8px 14px; cursor:pointer;">Close</button>
    </div>
  `;

  overlay.appendChild(panel);
  document.documentElement.appendChild(overlay);

  const closeBtn = overlay.querySelector('#ids-scrape-warning-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => overlay.remove());
  }
}

// Initialize selectors from localStorage if available
try {
  const savedNextSelector = localStorage.getItem('nextButtonSelector');
  if (savedNextSelector) {
    nextButtonSelector = savedNextSelector;
  }
} catch (error) {
  console.log('Error restoring selectors:', error);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.action) {
    case 'ping':
      sendResponse({ ok: true });
      return false;
    case 'checkLocationFilter':
      sendResponse({
        ok: true,
        hasLocationFilter: hasActiveLocationFilter()
      });
      return false;
    case 'getActiveFilterCodes':
      sendResponse({
        ok: true,
        codes: getActiveApolloFilterCodes()
      });
      return false;
    case 'selectNextButton':
      enableElementSelection('next');
      sendResponse({ ok: true });
      return false;
    case 'inputWizaLocations': {
      activeScrapeSite = getCurrentScrapeSite();
      if (activeScrapeSite !== 'wiza') {
        sendResponse({
          ok: false,
          error: 'wiza-tab-required',
          message: 'Open a Wiza app tab before inputting locations.'
        });
        return false;
      }
      if (isScrapingActive || isScrapeLoopRunning || wizaLocationInputInFlight) {
        sendResponse({
          ok: false,
          error: 'wiza-location-input-busy',
          message: 'Wiza location input is unavailable while scraping is active.'
        });
        return false;
      }

      const rawLocationList = typeof message.wizaLocationList === 'string'
        ? message.wizaLocationList
        : '';
      const locations = globalThis.WizaScraperHelpers?.splitLocationList?.(rawLocationList) || [];
      if (!locations.length) {
        sendResponse({
          ok: false,
          error: 'wiza-location-list-empty',
          message: 'Please enter at least one non-empty Wiza location per line or separated by commas.'
        });
        return false;
      }

      wizaLocationInputInFlight = true;
      applyWizaLocationFiltersWithRetry(locations)
        .then(result => sendResponse({
          ok: result.applied,
          applied: result.applied,
          reason: result.reason,
          selected: result.selected,
          message: result.applied ? '' : `Wiza location setup stopped: ${result.reason}.`
        }))
        .catch(error => sendResponse({
          ok: false,
          applied: false,
          error: 'wiza-location-input-error',
          message: error?.message || String(error)
        }))
        .finally(() => {
          wizaLocationInputInFlight = false;
        });
      return true;
    }
    case 'startScraping':
      activeScrapeSite = getCurrentScrapeSite();
      const rawWizaCompanyList = typeof message.wizaCompanyList === 'string'
        ? message.wizaCompanyList
        : '';
      const requestedWizaBatches = activeScrapeSite === 'wiza'
        ? (globalThis.WizaScraperHelpers?.splitCompanyList?.(rawWizaCompanyList) || [])
        : [];

      if (activeScrapeSite === 'wiza' && (isScrapingActive || isScrapeLoopRunning)) {
        logWiza('START_REJECTED', {
          reason: 'scrape-already-active',
          existingSession: wizaSessionId || null
        }, 'warn');
        sendResponse({ ok: false, error: 'scrape-already-active' });
        return false;
      }

      if (activeScrapeSite === 'apollo') {
        // Apollo's generated classes change; identify the field by its semantic label.
        const excludeTextArea = findExcludeTextArea();

        if (!excludeTextArea) {
          chrome.runtime.sendMessage({
            type: 'error',
            message: 'Please open the exclude text area first before starting the scraper'
          });
          sendResponse({ ok: false, error: 'exclude-area-missing' });
          return false;
        }
      }

      if (activeScrapeSite === 'wiza' && rawWizaCompanyList.trim() && !requestedWizaBatches.length) {
        const messageText = 'Please enter at least one non-empty Wiza company or domain per line.';
        chrome.runtime.sendMessage({ type: 'error', message: messageText });
        sendResponse({ ok: false, error: 'wiza-company-list-empty', message: messageText });
        return false;
      }

      securityChallengeNotified = false;
      stopSecurityChallengeObserver();

      if (isSecurityChallengeActive()) {
        handleSecurityChallengeDetected();
        sendResponse({ ok: false, error: 'security-challenge-active' });
        return false;
      }

      // Stop immediately if Apollo Access Denied block is present
      if (isAccessDeniedPresent()) {
        const msg = 'Access Denied detected on page. Scraping has been stopped to prevent further actions. Please resolve the block before retrying.';
        scrapeStopReason = 'access-denied';
        isScrapingActive = false;
        showScrapingStoppedWarning(msg);
        try { chrome.runtime.sendMessage({ type: 'error', message: msg }); } catch (e) {}
        cleanupMemory();
        sendResponse({ ok: false, error: 'access-denied' });
        return false;
      }
      
      // Reset variables for new scraping session
      currentPage = 1;
      scrapeIteration = 1;
      isScrapingActive = true;
      maxPages = parseInt(message.maxPages);
      const requestedWizaLoadSize = Number.parseInt(message.wizaLoadSize, 10);
      wizaLoadSize = WIZA_LOAD_SIZE_OPTIONS.includes(requestedWizaLoadSize)
        ? requestedWizaLoadSize
        : 100;
      scrapeMode = message.mode === 'realtime' ? 'realtime' : 'save';
      currentCid = typeof message.cid === 'string' ? message.cid.trim() : '';
      autoExcludeEnabled = message.autoExcludeEnabled !== false;
      const requestedAutoExcludeLimit = Number.parseInt(message.autoExcludeLimit, 10);
      autoExcludeLimit = Number.isFinite(requestedAutoExcludeLimit) && requestedAutoExcludeLimit >= 1
        ? requestedAutoExcludeLimit
        : DEFAULT_AUTO_EXCLUDE_LIMIT;
      scrapedRowIds.clear();
      collectedWebsites.clear();
      companyKeywordsByCompany.clear();
      apolloColumnIndexCache.clear();
      companyLeadCounts = new Map();
      realtimeErrorNotified = false;
      totalRowsScraped = 0; // Reset total row count for new session
      scrapeStopReason = 'running';
      wizaBatchRun = requestedWizaBatches.length
        ? { batches: requestedWizaBatches, batchIndex: -1 }
        : null;
      wizaBatchNumber = 0;
      wizaSessionId = '';

      if (scrapeMode === 'realtime' && !currentCid) {
        const warning = 'Realtime mode requires a CID before scraping can begin.';
        console.warn(warning);
        chrome.runtime.sendMessage({ type: 'error', message: warning }).catch(() => {});
        scrapeStopReason = 'missing-cid';
        isScrapingActive = false;
        cleanupMemory();
        sendResponse({ ok: false, error: 'cid-missing' });
        return false;
      }

      console.log(`Starting new scraping session (mode=${scrapeMode}, cid=${currentCid || 'n/a'})...`);
      startScraping().catch(error => {
        console.error('[WIZA] Failed to start scraping:', error);
        scrapeStopReason = 'wiza-start-error';
        isScrapingActive = false;
        cleanupMemory();
      });
      sendResponse({
        ok: true,
        started: true,
        wizaBatchCount: requestedWizaBatches.length || null
      });
      return false;
    case 'stopScraping':
      console.log('Stop command received');
      scrapeStopReason = 'manual-stop';
      isScrapingActive = false;
      if (!isScrapeLoopRunning) {
        cleanupMemory();
      }
      sendResponse({ ok: true, stopped: true });
      return false;
    case 'stopAndExclude':
      console.log('Stop + exclude command received');
      if (isSeamlessScrape() || isSeamlessSearchPage() || isWizaScrape() || isWizaAppPage()) {
        console.log('Ignoring exclude action on the active non-Apollo site. Stopping the scrape only.');
        scrapeStopReason = 'manual-stop';
        stopAndExcludeRequested = false;
        isScrapingActive = false;
        if (!isScrapeLoopRunning) {
          cleanupMemory();
        }
        sendResponse({ ok: true, stopped: true, excluded: false });
        return false;
      }
      scrapeStopReason = 'manual-stop-and-exclude';
      stopAndExcludeRequested = true;
      isScrapingActive = false;
      if (!isScrapeLoopRunning) {
        runStopAndExclude();
      }
      sendResponse({ ok: true, stopAndExclude: true });
      return false;
  }
  return false;
});

function hasActiveLocationFilter() {
  const finderFilters = document.getElementById('finder-filters');
  if (!finderFilters) {
    return false;
  }

  const directAccordions = Array.from(
    finderFilters.querySelectorAll(':scope > .zp-accordion, :scope > div > .zp-accordion')
  );
  const locationAccordion = directAccordions[8] || directAccordions.find(accordion => {
    const header = accordion.querySelector('.zp-accordion-header');
    if (!header) {
      return false;
    }

    const text = (header.textContent || '').replace(/\s+/g, ' ').trim();
    return header.querySelector('.apollo-icon-location') || text.includes('Location');
  });

  if (!locationAccordion) {
    return false;
  }

  const header = locationAccordion.querySelector('.zp-accordion-header');
  if (!header) {
    return false;
  }

  const hasFilterCount = Boolean(
    header.querySelector('button [data-elem="button-label"], button .zp_jHZ7B')
  );
  const hasSelectedValues = Array.from(
    locationAccordion.querySelectorAll('.zp-accordion-header-extra .zp_Qtrj1')
  ).some(node => {
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    return text && text !== 'Person Locations:';
  });

  return hasFilterCount || hasSelectedValues;
}

function getFinderFiltersRoot() {
  return document.getElementById('finder-filters');
}

function normalizeFilterText(text) {
  return (text || '').replace(/\s+/g, ' ').trim();
}

function headerMatchesFilter(text, matchers) {
  return matchers.some(matcher => {
    if (typeof matcher === 'string') {
      return text.includes(matcher);
    }
    return matcher.test(text);
  });
}

function accordionHasActiveSelection(accordion) {
  if (!accordion) {
    return false;
  }

  const header = accordion.querySelector('.zp-accordion-header');
  if (!header) {
    return false;
  }

  const headerText = normalizeFilterText(header.textContent);
  const hasFilterCount = Boolean(
    header.querySelector('button [data-elem="button-label"], button .zp_jHZ7B')
  );
  const hasSelectedValues = Array.from(
    accordion.querySelectorAll('.zp-accordion-header-extra .zp_Qtrj1')
  ).some(node => {
    const text = normalizeFilterText(node.textContent);
    return text && text !== `${headerText}:`;
  });

  return hasFilterCount || hasSelectedValues;
}

function findAccordionByHeaderMatchers(matchers) {
  const finderFilters = getFinderFiltersRoot();
  if (!finderFilters) {
    return null;
  }

  const accordions = Array.from(finderFilters.querySelectorAll('.zp-accordion'));
  return accordions.find(accordion => {
    const header = accordion.querySelector('.zp-accordion-header');
    if (!header) {
      return false;
    }

    const headerText = normalizeFilterText(header.textContent);
    return headerMatchesFilter(headerText, matchers);
  }) || null;
}

function getActiveApolloFilterCodes() {
  const filterChecks = [
    { code: 'EMP', matchers: ['Employee Size'] },
    { code: 'REV', matchers: ['Revenue'] },
    { code: 'IND', matchers: ['SIC', 'NAICS', 'Industry'] }
  ];

  return filterChecks
    .filter(({ matchers }) => accordionHasActiveSelection(findAccordionByHeaderMatchers(matchers)))
    .map(({ code }) => code);
}

function enableElementSelection(mode) {
  console.log('Enabling element selection for mode:', mode);
  
  const existingStyle = document.getElementById('highlight-style');
  if (existingStyle) {
    existingStyle.remove();
  }
  
  const style = document.createElement('style');
  style.id = 'highlight-style';
  style.textContent = `
    .ids-hover-highlight {
      outline: 2px solid #ff0000 !important;
      outline-offset: -2px !important;
      background-color: rgba(255, 0, 0, 0.1) !important;
      cursor: pointer !important;
    }
  `;
  document.head.appendChild(style);
  
  document.removeEventListener('mouseover', mouseOverHandler);
  document.removeEventListener('mouseout', mouseOutHandler);
  document.removeEventListener('click', clickHandler, true);
  
  document.addEventListener('mouseover', mouseOverHandler);
  document.addEventListener('mouseout', mouseOutHandler);
  document.addEventListener('click', (e) => clickHandler(e, mode), true);
  
  console.log('Element selection enabled with mode:', mode);
}

function mouseOverHandler(e) {
  e.stopPropagation();
  if (lastHoveredElement) {
    lastHoveredElement.classList.remove('ids-hover-highlight');
  }
  lastHoveredElement = e.target;
  e.target.classList.add('ids-hover-highlight');
}

function mouseOutHandler(e) {
  e.stopPropagation();
  e.target.classList.remove('ids-hover-highlight');
}

function clickHandler(e, mode) {
  e.preventDefault();
  e.stopPropagation();
  
  console.log('Click handler called with mode:', mode);
  
  if (mode === 'next') {
    // Apollo and Seamless expose different stable pagination selectors.
    nextButtonSelector = isSeamlessSearchPage()
      ? SEAMLESS_NEXT_BUTTON_SELECTOR
      : 'button[aria-label="Next"]';
    console.log('Stored next button selector:', nextButtonSelector);
  }
  
  const style = document.getElementById('highlight-style');
  if (style) {
    style.remove();
  }
  
  document.removeEventListener('mouseover', mouseOverHandler);
  document.removeEventListener('mouseout', mouseOutHandler);
  document.removeEventListener('click', clickHandler, true);
  
  if (lastHoveredElement) {
    lastHoveredElement.classList.remove('ids-hover-highlight');
  }
  
  localStorage.setItem('nextButtonSelector', nextButtonSelector);
  
  alert('Next button has been set!');
  chrome.runtime.sendMessage({
    type: 'nextButtonSelected',
    selector: nextButtonSelector
  });
}

function getSeamlessCells(row) {
  if (!row) {
    return [];
  }
  return Array.from(row.children).filter(child => child.matches(SEAMLESS_CELL_SELECTOR));
}

function getWizaCells(row) {
  if (!row) {
    return [];
  }
  return Array.from(row.children).filter(child => child.matches('td[role="cell"]'));
}

function getWizaHeaderLabels() {
  return Array.from(document.querySelectorAll(WIZA_HEADER_SELECTOR))
    .map(header => globalThis.WizaScraperHelpers?.normalizeText?.(header.textContent) || '');
}

function getWizaRowBasicData(row) {
  const basicData = {
    'LinkedIn URL': '',
    'LinkedIn Company': '',
    Website: ''
  };
  const cells = getWizaCells(row);
  const headers = getWizaHeaderLabels();

  cells.forEach((cell, index) => {
    const text = globalThis.WizaScraperHelpers?.normalizeText?.(cell.textContent)
      || normalizeApolloText(cell.textContent);
    const urls = collectUrlsFromElement(cell);
    const label = headers[index] || (text || urls.length ? `Column_${index + 1}` : '');
    const urlClassification = globalThis.WizaScraperHelpers?.classifyUrls?.(urls) || {
      linkedinPeople: [],
      linkedinCompany: [],
      websites: [],
      social: []
    };

    // The first and last Wiza cells are selection/action cells without a
    // user-facing column. Do not emit generated empty columns for them.
    if (index === 0 || !label) {
      return;
    }

    if (urlClassification.linkedinPeople.length && !basicData['LinkedIn URL']) {
      basicData['LinkedIn URL'] = urlClassification.linkedinPeople[0];
    }
    if (urlClassification.linkedinCompany.length && !basicData['LinkedIn Company']) {
      basicData['LinkedIn Company'] = urlClassification.linkedinCompany[0];
    }
    if (urlClassification.websites.length && !basicData.Website) {
      basicData.Website = urlClassification.websites[0];
    }

    // Wiza's social icons are links with no visible text. Keep the visible
    // Wiza columns, but never copy X/Facebook/etc. into the lead LinkedIn
    // field or into a generic fallback URL field.
    if (label && label !== 'Column_' + (index + 1)) {
      basicData[label] = text;
    } else if (text) {
      basicData[`Column_${index + 1}_Text`] = text;
    }
  });

  return basicData;
}

function getSeamlessHeaderLabels() {
  const headerRow = document.querySelector(SEAMLESS_HEADER_ROW_SELECTOR);
  if (!headerRow) {
    return [];
  }
  return Array.from(headerRow.children)
    .filter(child => child.matches(SEAMLESS_HEADER_CELL_SELECTOR))
    .map(cell => normalizeSeamlessText(cell.textContent));
}

function normalizeSeamlessText(text) {
  return (text || '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getUniqueDataKey(label, index, usedKeys) {
  const baseKey = label || `Column_${index + 1}`;
  let key = baseKey;
  let suffix = 2;
  while (usedKeys.has(key)) {
    key = `${baseKey} (${suffix})`;
    suffix += 1;
  }
  usedKeys.add(key);
  return key;
}

function getSeamlessRowBasicData(row) {
  const basicData = {
    'LinkedIn URL': '',
    'LinkedIn Company': ''
  };
  const cells = getSeamlessCells(row);
  const headers = getSeamlessHeaderLabels();
  const usedKeys = new Set();

  cells.forEach((cell, index) => {
    const label = headers[index] || '';
    const isCheckboxCell = index === 0;
    const isActionsCell = label.toLowerCase() === 'actions'
      || Boolean(cell.querySelector('button[class*="FindResearchButton"]'));
    if (isCheckboxCell || isActionsCell) {
      return;
    }

    const cleanText = normalizeSeamlessText(cell.textContent);
    const urls = collectUrlsFromElement(cell)
      .map(url => url.trim())
      .filter(Boolean)
      .filter((url, urlIndex, allUrls) => allUrls.indexOf(url) === urlIndex);
    const urlClassification = classifyUrls(urls);
    const normalizedLabel = label.toLowerCase();

    // Keep Apollo-compatible derived fields while preserving the original
    // visible Seamless social columns. Only the matching social column may
    // populate each field, so a contact profile cannot become a company URL
    // and vice versa.
    if (normalizedLabel === 'contact socials' && urlClassification.linkedinPeople.length) {
      basicData['LinkedIn URL'] = urlClassification.linkedinPeople[0];
    }
    if (normalizedLabel === 'company social' && urlClassification.linkedinCompany.length) {
      basicData['LinkedIn Company'] = urlClassification.linkedinCompany[0];
    }

    const outputLabel = {
      title: 'Job Title',
      industries: 'Industry',
      'sic codes': 'SIC Code',
      'employee size': 'Company Size',
      revenue: 'Source Revenue',
      'contact location': 'Location'
    }[normalizedLabel] || label;
    const key = getUniqueDataKey(outputLabel, index, usedKeys);

    // Keep the visible cell value. Social cells have icon-only links, so use
    // their visible hrefs when they do not expose text.
    basicData[key] = cleanText || urls.join(', ');
  });

  return basicData;
}

function getRowBasicData(row) {
  const basicData = {};
  const ktrQpElements = row.querySelectorAll(APOLLO_CELL_SELECTOR);
  
  Array.from(ktrQpElements).forEach((element, index) => {
    const cleanText = element.textContent
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/[\n\r\t]/g, '');
    
    const urlCandidates = collectUrlsFromElement(element);

    if (urlCandidates.length) {
      if (HOT_PATH_DEBUG) {
        console.log(`[DEBUG] Found ${urlCandidates.length} URL candidates in column ${index + 1}`);
      }
      const columnClassification = classifyUrls(urlCandidates);
      if (HOT_PATH_DEBUG) {
        console.log('[DEBUG] Column classification:', columnClassification);
      }

      if (!basicData['Apollo Link'] && columnClassification.apolloPeople.length) {
        basicData['Apollo Link'] = columnClassification.apolloPeople[0];
      }

      if (!basicData['LinkedIn URL'] && columnClassification.linkedinPeople.length) {
        basicData['LinkedIn URL'] = columnClassification.linkedinPeople[0];
      }

      if (!basicData['LinkedIn Company'] && columnClassification.linkedinCompany.length) {
        basicData['LinkedIn Company'] = columnClassification.linkedinCompany[0];
      }

      if (!basicData['Apollo_Company_URL'] && columnClassification.apolloCompany.length) {
        basicData['Apollo_Company_URL'] = columnClassification.apolloCompany[0];
      }

      if (columnClassification.social.length) {
        basicData['Social_URLs'] = columnClassification.social.join(', ');
      } else if (!Object.prototype.hasOwnProperty.call(basicData, 'Social_URLs')) {
        basicData['Social_URLs'] = '';
      }

      if (columnClassification.websites.length) {
        basicData['Website'] = columnClassification.websites.join(', ');
      } else if (!Object.prototype.hasOwnProperty.call(basicData, 'Website')) {
        basicData['Website'] = '';
      }

      const fallbackCandidates = [
        columnClassification.apolloPeople[0],
        columnClassification.linkedinPeople[0],
        columnClassification.linkedinCompany[0],
        columnClassification.apolloCompany[0],
        columnClassification.websites[0],
        columnClassification.social[0],
        columnClassification.uncategorized[0]
      ];
      const fallbackUrl = fallbackCandidates.find(Boolean);

      if (fallbackUrl && !basicData[`Column_${index + 1}_URL`]) {
        basicData[`Column_${index + 1}_URL`] = fallbackUrl;
      } else if (!basicData[`Column_${index + 1}_URL`]) {
        basicData[`Column_${index + 1}_URL`] = '';
      }
    } else {
      if (HOT_PATH_DEBUG) {
        console.log(`[DEBUG] No links found in column ${index + 1}`);
      }
      if (!basicData[`Column_${index + 1}_URL`]) {
        basicData[`Column_${index + 1}_URL`] = '';
      }
    }
    
    basicData[`Column_${index + 1}_Text`] = cleanText;
  });

  const companyName = getApolloColumnText(row, APOLLO_COMPANY_COLUMN_ID, 'Company');
  if (companyName) {
    basicData.Company = companyName;
  } else if (!Object.prototype.hasOwnProperty.call(basicData, 'Company')) {
    basicData.Company = '';
  }

  const keywordCell = getApolloCellByColumnId(row, APOLLO_COMPANY_KEYWORDS_COLUMN_ID, 'Company · Keywords');
  const visibleKeywords = extractVisibleCompanyKeywords(keywordCell);
  basicData['Company Keywords'] = visibleKeywords.join(', ');
  
  return basicData;
}

function normalizeApolloText(text) {
  return (text || '')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getApolloColumnIndex(dataId, labelText = '') {
  if (apolloColumnIndexCache.has(dataId)) {
    return apolloColumnIndexCache.get(dataId);
  }

  const headers = Array.from(document.querySelectorAll('[role="columnheader"]'));
  const matchingHeader = headers.find(header => header.getAttribute('data-id') === dataId)
    || headers.find(header => {
      const headerText = normalizeApolloText(header.textContent).toLowerCase();
      return labelText && headerText === labelText.toLowerCase();
    });
  const columnIndex = matchingHeader?.getAttribute('aria-colindex') || '';
  if (columnIndex) {
    apolloColumnIndexCache.set(dataId, columnIndex);
  }
  return columnIndex;
}

function getApolloCellByColumnId(row, dataId, labelText = '') {
  if (!row) {
    return null;
  }

  const columnIndex = getApolloColumnIndex(dataId, labelText);
  if (columnIndex) {
    const gridCell = row.querySelector(`[role="gridcell"][aria-colindex="${columnIndex}"]`);
    if (gridCell) {
      return gridCell;
    }
  }

  // Keep a direct data-id fallback for pages where Apollo renders the cell
  // before its column header (or changes the column ordering dynamically).
  return row.querySelector(`[role="cell"][data-id="${dataId}"] [role="gridcell"]`)
    || row.querySelector(`[data-id="${dataId}"][role="gridcell"]`)
    || null;
}

function getApolloColumnText(row, dataId, labelText = '') {
  const cell = getApolloCellByColumnId(row, dataId, labelText);
  return normalizeApolloText(cell?.textContent || '');
}

function uniqueValues(values) {
  const seen = new Set();
  const unique = [];
  values.forEach(value => {
    const normalized = normalizeApolloText(value);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      return;
    }
    seen.add(key);
    unique.push(normalized);
  });
  return unique;
}

function extractVisibleCompanyKeywords(keywordCell) {
  if (!keywordCell) {
    return [];
  }

  // Apollo changes generated zp_* class names between deployments. The old
  // table used .zp_z4aAi, while the current table renders keyword labels as
  // text-caption-medium spans (for example .zp_AnNVi).
  const badgeElements = keywordCell.querySelectorAll(
    '.zp_z4aAi, span.text-caption-medium, [data-has-tooltip="true"] span'
  );
  const badgeTexts = Array.from(badgeElements)
    .map(span => normalizeApolloText(span.textContent))
    .filter(text => text && text !== '-' && !/^\+\d+$/.test(text));

  return uniqueValues(badgeTexts);
}

function getHiddenCompanyKeywordCount(keywordCell) {
  if (!keywordCell) {
    return 0;
  }

  const countText = Array.from(keywordCell.querySelectorAll(
    '.zp_z4aAi, span.text-caption-medium, [data-has-tooltip="true"] span'
  ))
    .map(span => normalizeApolloText(span.textContent))
    .find(text => /^\+\d+$/.test(text));
  return countText ? parseInt(countText.slice(1), 10) || 0 : 0;
}

function getCompanyKeywordClickTarget(keywordCell) {
  if (!keywordCell) {
    return null;
  }

  return keywordCell.querySelector('button[aria-expanded]')
    || keywordCell.querySelector('button.zp_QK3WG')
    || keywordCell.querySelector('button.zp_FDc6z')
    || keywordCell.querySelector('button')
    || keywordCell;
}

function getCompanyKeywordPopoverValues() {
  const selectors = [
    'select[name="contactLists"][multiple] option',
    '.zp_cOwNM select[multiple] option',
    '[data-testid="standalone-popover-v2-backdrop"] + div select[multiple] option'
  ];
  const options = selectors.flatMap(selector => Array.from(document.querySelectorAll(selector)));
  return uniqueValues(options.map(option => option.value || option.textContent));
}

function closeCompanyKeywordPopover() {
  const backdrop = document.querySelector('[data-testid="standalone-popover-v2-backdrop"]');
  if (backdrop instanceof HTMLElement) {
    backdrop.click();
  }
}

async function waitForCompanyKeywordPopoverValues(timeoutMs = 1500, intervalMs = 60) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const values = getCompanyKeywordPopoverValues();
    if (values.length) {
      return values;
    }
    await delay(intervalMs);
  }
  return [];
}

async function waitForCompanyKeywordPopoverClosed(timeoutMs = 600, intervalMs = 50) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!getCompanyKeywordPopoverValues().length) {
      return true;
    }
    await delay(intervalMs);
  }
  return !getCompanyKeywordPopoverValues().length;
}

async function enrichCompanyKeywords(row, rowData) {
  const timingStart = getNowMs();
  const keywordCell = getApolloCellByColumnId(row, APOLLO_COMPANY_KEYWORDS_COLUMN_ID, 'Company · Keywords');
  const companyName = rowData.Company || getApolloColumnText(row, APOLLO_COMPANY_COLUMN_ID, 'Company');
  const companyKey = (rowData.Apollo_Company_URL || companyName || '').toLowerCase();
  const visibleKeywords = extractVisibleCompanyKeywords(keywordCell);
  const hiddenCount = getHiddenCompanyKeywordCount(keywordCell);
  const complete = (details = {}) => ({
    hiddenCount,
    elapsedMs: getNowMs() - timingStart,
    ...details
  });

  if (companyKey && companyKeywordsByCompany.has(companyKey)) {
    rowData['Company Keywords'] = companyKeywordsByCompany.get(companyKey);
    return complete({ cacheHit: true });
  }

  if (!hiddenCount) {
    const keywords = visibleKeywords.join(', ');
    rowData['Company Keywords'] = keywords;
    if (companyKey) {
      companyKeywordsByCompany.set(companyKey, keywords);
    }
    return complete();
  }

  closeCompanyKeywordPopover();
  await waitForCompanyKeywordPopoverClosed();
  const clickTarget = getCompanyKeywordClickTarget(keywordCell);
  if (clickTarget instanceof HTMLElement) {
    clickTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    clickTarget.click();
    const popoverKeywords = await waitForCompanyKeywordPopoverValues();
    closeCompanyKeywordPopover();

    if (popoverKeywords.length) {
      const keywords = popoverKeywords.join(', ');
      rowData['Company Keywords'] = keywords;
      if (companyKey) {
        companyKeywordsByCompany.set(companyKey, keywords);
      }
      return complete({ popoverAttempted: true, popoverResolved: true });
    }
  }

  const fallbackKeywords = visibleKeywords.join(', ');
  rowData['Company Keywords'] = fallbackKeywords;
  return complete({ popoverAttempted: true, popoverResolved: false });
}

function generateRowId(row) {
  try {
    if (isWizaScrape()) {
      const wizaIndex = row?.getAttribute('data-p-index') || row?.getAttribute('data-index');
      if (wizaIndex !== null && wizaIndex !== '') {
        return wizaBatchNumber > 0
          ? `wiza:batch-${wizaBatchNumber}:${wizaIndex}`
          : `wiza:${wizaIndex}`;
      }
    }
    const texts = getActiveRowCells(row)
      .map(el => el.textContent.trim())
      .join('|');
    
    return btoa(encodeURIComponent(texts));
  } catch (error) {
    console.error('Error generating row ID:', error);
    return `row_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}

// Utility wait
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function formatElapsedTime(ms) {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms)}ms`;
}

function getApolloRows() {
  return Array.from(document.querySelectorAll(APOLLO_ROW_SELECTOR));
}

function getWizaRows() {
  return Array.from(document.querySelectorAll(WIZA_ROW_SELECTOR));
}

function getSeamlessRows() {
  return Array.from(document.querySelectorAll(SEAMLESS_ROW_SELECTOR));
}

function getSeamlessNextButtons() {
  const candidates = Array.from(document.querySelectorAll(
    `${SEAMLESS_NEXT_BUTTON_SELECTOR}, ${SEAMLESS_PAGINATION_BUTTON_SELECTOR}`
  ));
  const uniqueCandidates = Array.from(new Set(candidates));
  return uniqueCandidates.filter(button => normalizeSeamlessText(button.textContent).toLowerCase() === 'next');
}

function getActiveRows() {
  if (isWizaScrape()) {
    return getWizaRows();
  }
  return isSeamlessScrape() ? getSeamlessRows() : getApolloRows();
}

function getActiveRowCells(row) {
  if (isWizaScrape()) {
    return getWizaCells(row);
  }
  return isSeamlessScrape()
    ? getSeamlessCells(row)
    : Array.from(row?.querySelectorAll(APOLLO_CELL_SELECTOR) || []);
}

function getApolloTableBusyElement() {
  const tableContent = document.querySelector(APOLLO_TABLE_CONTENT_SELECTOR);
  const treeGrid = document.querySelector('[role="treegrid"]');
  return tableContent?.closest('[aria-busy]') || treeGrid?.closest('[aria-busy]') || null;
}

function getApolloTableBusyState() {
  const busyElement = getApolloTableBusyElement();
  if (!busyElement) {
    return null;
  }
  return busyElement.getAttribute('aria-busy') === 'true';
}

function getActiveTableBusyState() {
  if (isWizaScrape() || isSeamlessScrape()) {
    return null;
  }
  return getApolloTableBusyState();
}

function getRowTextSignature(row) {
  return getActiveRowCells(row)
    .map(cell => cell.textContent.trim().replace(/\s+/g, ' '))
    .join('|');
}

function getMeaningfulCellCount(row) {
  return getActiveRowCells(row)
    .filter(cell => cell.textContent.trim().replace(/\s+/g, ' ').length > 0)
    .length;
}

function isRowMeaningfullyLoaded(row) {
  if (!row) {
    return false;
  }
  const meaningfulCells = getMeaningfulCellCount(row);
  if (meaningfulCells >= 3) {
    return true;
  }
  return getActiveRowCells(row).some(cell => cell.querySelector('a[href]'));
}

function getCurrentPageFromPagination() {
  if (isWizaScrape()) {
    return null;
  }
  if (isSeamlessScrape()) {
    try {
      const urlPage = new URL(window.location.href).searchParams.get('page');
      const parsedUrlPage = urlPage ? parseInt(urlPage, 10) : NaN;
      if (!Number.isNaN(parsedUrlPage)) {
        return parsedUrlPage;
      }
    } catch (error) {
      // Fall back to the rendered range when the URL is not available.
    }

    const renderedText = normalizeSeamlessText(document.body?.textContent || '');
    const rangeMatch = renderedText.match(/Showing\s+(\d+)\s*-\s*(\d+)\s+of\s+(\d+)/i);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      const pageSize = Math.max(1, end - start + 1);
      return Math.floor((start - 1) / pageSize) + 1;
    }
    return null;
  }

  const comboValue = document.querySelector(APOLLO_PAGE_VALUE_SELECTOR)?.textContent?.trim();
  const comboParsed = comboValue ? parseInt(comboValue.replace(/[^0-9]/g, ''), 10) : NaN;
  if (!Number.isNaN(comboParsed)) {
    return comboParsed;
  }

  const selectValue = document.querySelector(APOLLO_PAGE_SELECT_SELECTOR)?.value?.trim();
  const selectParsed = selectValue ? parseInt(selectValue.replace(/[^0-9]/g, ''), 10) : NaN;
  if (!Number.isNaN(selectParsed)) {
    return selectParsed;
  }

  return null;
}

function getResultsState() {
  const rows = getActiveRows();
  const meaningfulRows = rows.filter(isRowMeaningfullyLoaded);
  return {
    page: getCurrentPageFromPagination(),
    rowCount: meaningfulRows.length,
    firstRowSignature: meaningfulRows.length ? getRowTextSignature(meaningfulRows[0]) : '',
    signature: meaningfulRows.map(getRowTextSignature).join('||'),
    tableBusy: getActiveTableBusyState()
  };
}

function summarizeResultsState(state, { expectedPage = null, previousState = null } = {}) {
  const signatureChanged = previousState
    ? Boolean(state.signature && state.signature !== previousState.signature)
    : null;
  const firstRowChanged = previousState
    ? Boolean(state.firstRowSignature && state.firstRowSignature !== previousState.firstRowSignature)
    : null;
  return {
    expectedPage: expectedPage ?? 'unknown',
    page: state.page ?? 'unknown',
    rowCount: state.rowCount,
    tableBusy: state.tableBusy === true ? 'yes' : state.tableBusy === false ? 'no' : 'unknown',
    signatureChanged,
    firstRowChanged
  };
}

// Wait for Apollo to become idle and for the currently rendered rows to stop
// changing. A last page may have fewer than five rows, so one meaningful row
// is enough to prove it is ready once the table is no longer busy.
async function waitForRowsToStabilize(maxWaitMs = 30000, samples = 2, intervalMs = 100) {
  const start = Date.now();
  let lastSignature = '';
  let stableSamples = 0;
  let lastState = getResultsState();
  while (Date.now() - start < maxWaitMs) {
    const state = getResultsState();
    lastState = state;
    if (state.tableBusy !== true && state.rowCount > 0 && state.signature && state.signature === lastSignature) {
      stableSamples += 1;
      if (stableSamples >= samples) {
        return { ready: true, state };
      }
    } else {
      stableSamples = 0;
      lastSignature = state.signature;
    }
    await delay(intervalMs);
  }
  return { ready: false, state: lastState };
}

function getWizaScrollContainer() {
  const containers = Array.from(document.querySelectorAll(WIZA_SCROLL_CONTAINER_SELECTOR));
  return containers.find(container => {
    if (!isElementVisible(container)) {
      return false;
    }
    return container.scrollHeight > container.clientHeight + 1;
  }) || containers.find(isElementVisible) || null;
}

function formatWizaLogDetails(details = {}) {
  try {
    return JSON.stringify(details);
  } catch (error) {
    return JSON.stringify({ details: 'unserializable' });
  }
}

function logWiza(phase, details = {}, level = 'log') {
  const message = `[WIZA][session=${wizaSessionId || 'unknown'}][${phase}] ${formatWizaLogDetails(details)}`;
  (console[level] || console.log)(message);
}

function getWizaElementMetrics(element) {
  if (!element) {
    return null;
  }
  const rect = element.getBoundingClientRect();
  return {
    top: Math.round(rect.top),
    bottom: Math.round(rect.bottom),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    inViewport: rect.bottom > 0 && rect.top < window.innerHeight
  };
}

function getWizaScrollMetrics(container) {
  if (!container) {
    return null;
  }
  return {
    scrollTop: Math.round(container.scrollTop),
    clientHeight: Math.round(container.clientHeight),
    scrollHeight: Math.round(container.scrollHeight),
    atBottom: container.scrollTop >= container.scrollHeight - container.clientHeight - 1
  };
}

function getWizaLocationFilterButton() {
  return Array.from(document.querySelectorAll('button'))
    .filter(isElementVisible)
    .find(button => {
      const label = Array.from(button.querySelectorAll('label'))
        .map(node => normalizeApolloText(node.textContent))
        .find(text => text === 'Location');
      return label === 'Location' || normalizeApolloText(button.textContent) === 'Location';
    }) || null;
}

function getWizaLocationSearchInput() {
  const candidates = Array.from(document.querySelectorAll('input'))
    .filter(input => {
      const marker = [
        input.getAttribute('aria-placeholder'),
        input.getAttribute('placeholder')
      ].filter(Boolean).join(' ');
      return /type\s+to\s+search\s+for\s+locations/i.test(marker);
    });
  return candidates.find(isElementVisible) || candidates[0] || null;
}

function getWizaLocationFilterScope(input = getWizaLocationSearchInput()) {
  const tags = input?.closest?.('[data-tags]');
  if (!tags) {
    return null;
  }

  let node = tags.parentElement;
  while (node && node !== document.body) {
    const locationInput = node.querySelector?.('input[aria-placeholder="Type to search for locations"]');
    if (locationInput === input && node.querySelector?.('[role="listbox"]')) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function isWizaLocationOperationActive() {
  return isScrapingActive || wizaLocationInputInFlight;
}

async function waitForWizaLocationElement(getElement, timeoutMs = WIZA_LOCATION_ACTION_TIMEOUT_MS, intervalMs = 80) {
  const start = Date.now();
  while (isWizaLocationOperationActive() && Date.now() - start < timeoutMs) {
    const element = getElement();
    if (element) {
      return element;
    }
    await delay(intervalMs);
  }
  return null;
}

function getWizaLocationSelectionLabels(input = getWizaLocationSearchInput()) {
  const tags = input?.closest?.('[data-tags]');
  if (!tags) {
    return [];
  }
  return Array.from(tags.children)
    .filter(child => child !== input && !child.contains(input))
    .map(child => normalizeApolloText(child.textContent))
    .filter(Boolean);
}

function isWizaLocationSelected(location, input = getWizaLocationSearchInput()) {
  const normalizedLocation = normalizeApolloText(location).toLocaleLowerCase();
  return getWizaLocationSelectionLabels(input)
    .some(value => value.toLocaleLowerCase() === normalizedLocation);
}

function findWizaLocationOption(location, input = getWizaLocationSearchInput()) {
  const scope = getWizaLocationFilterScope(input);
  if (!scope) {
    return null;
  }

  const normalizedLocation = normalizeApolloText(location);
  const optionId = `multiselect-option-${normalizedLocation.toLocaleLowerCase()}`;
  const optionById = document.getElementById(optionId);
  if (optionById && scope.contains(optionById) && isElementVisible(optionById)) {
    return optionById;
  }

  return Array.from(scope.querySelectorAll('[role="option"]'))
    .filter(isElementVisible)
    .find(option => {
      const label = option.querySelector('label');
      const optionText = normalizeApolloText(label?.textContent || option.textContent);
      return optionText.toLocaleLowerCase() === normalizedLocation.toLocaleLowerCase();
    }) || null;
}

async function waitForWizaLocationFilterInput(timeoutMs = WIZA_LOCATION_ACTION_TIMEOUT_MS) {
  const existingInput = getWizaLocationSearchInput();
  if (existingInput && isElementVisible(existingInput)) {
    return existingInput;
  }

  const button = await waitForWizaLocationElement(getWizaLocationFilterButton, timeoutMs, 80);
  if (!button) {
    return null;
  }
  button.click();
  return waitForWizaLocationElement(
    () => getWizaLocationSearchInput() && isElementVisible(getWizaLocationSearchInput())
      ? getWizaLocationSearchInput()
      : null,
    timeoutMs,
    80
  );
}

function setWizaLocationSearchValue(input, value) {
  if (!input) {
    return false;
  }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return input.value === value;
}

async function selectWizaLocation(location, locationNumber, totalLocations) {
  if (!isWizaLocationOperationActive()) {
    return { selected: false, reason: 'cancelled' };
  }

  const input = await waitForWizaLocationFilterInput();
  if (!input) {
    return { selected: false, reason: 'location-filter-not-found' };
  }
  if (isWizaLocationSelected(location, input)) {
    return { selected: true, reason: 'already-selected' };
  }
  if (!setWizaLocationSearchValue(input, location)) {
    return { selected: false, reason: 'location-input-value-not-set' };
  }

  const option = await waitForWizaLocationElement(
    () => findWizaLocationOption(location, input),
    WIZA_LOCATION_ACTION_TIMEOUT_MS,
    80
  );
  if (!option) {
    return { selected: false, reason: 'location-option-not-found' };
  }

  logWiza('LOCATION_SELECT', {
    location,
    locationNumber,
    totalLocations,
    optionId: option.id || null
  });
  option.click();
  await delay(0);
  return { selected: true, reason: 'selected' };
}

async function applyWizaLocationFilters(locations) {
  const normalizedLocations = globalThis.WizaScraperHelpers?.splitLocationList?.(locations) || [];
  for (let index = 0; index < normalizedLocations.length; index += 1) {
    if (!isWizaLocationOperationActive()) {
      return { applied: false, reason: 'cancelled', selected: index };
    }
    const location = normalizedLocations[index];
    const result = await selectWizaLocation(location, index + 1, normalizedLocations.length);
    if (!result.selected) {
      return { applied: false, reason: result.reason, selected: index };
    }
  }
  return { applied: true, reason: normalizedLocations.length ? 'selected' : 'no-locations', selected: normalizedLocations.length };
}

async function applyWizaLocationFiltersWithRetry(locations) {
  const normalizedLocations = globalThis.WizaScraperHelpers?.splitLocationList?.(locations) || [];
  for (let attempt = 1; attempt <= WIZA_LOCATION_RETRY_LIMIT && isWizaLocationOperationActive(); attempt += 1) {
    const result = await applyWizaLocationFilters(normalizedLocations);
    if (result.applied || result.reason === 'cancelled') {
      return result;
    }
    if (attempt < WIZA_LOCATION_RETRY_LIMIT && isWizaLocationOperationActive()) {
      logWiza('LOCATION_RETRY', {
        attempt,
        nextAttempt: attempt + 1,
        reason: result.reason,
        selected: result.selected
      }, 'warn');
      await delay(250);
    }
  }
  return { applied: false, reason: 'location-retry-exhausted', selected: 0 };
}

function getWizaCompanySearchInput() {
  return globalThis.WizaScraperHelpers?.findWizaCompanySearchInput?.(document, isElementVisible) || null;
}

function getWizaCompanyFilterScope() {
  return globalThis.WizaScraperHelpers?.findWizaCompanyFilterScope?.(document, isElementVisible) || null;
}

function getWizaCompanySelectionSnapshot() {
  return globalThis.WizaScraperHelpers?.getWizaCompanySelectionSnapshot?.(document, isElementVisible) ?? null;
}

function getWizaClearCompanyButton() {
  return globalThis.WizaScraperHelpers?.findWizaClearCompanyButton?.(document, isElementVisible) || null;
}

function getWizaBulkCompanyButton() {
  return Array.from(document.querySelectorAll('button'))
    .filter(button => normalizeApolloText(button.textContent).toLowerCase() === 'bulk company search')
    .find(isElementVisible) || null;
}

function getWizaBulkCompanyTextarea() {
  return Array.from(document.querySelectorAll('textarea'))
    .filter(textarea => {
      const placeholder = textarea.getAttribute('placeholder') || '';
      return /e\.g\.|wiza|company/i.test(placeholder);
    })
    .find(isElementVisible) || null;
}

function getWizaIncludeButton() {
  const textarea = getWizaBulkCompanyTextarea();
  let node = textarea;
  while (node && node !== document.body) {
    const includeButton = Array.from(node.querySelectorAll?.('button') || [])
      .filter(button => normalizeApolloText(button.textContent).toLowerCase() === 'include')
      .find(isElementVisible);
    if (includeButton) {
      return includeButton;
    }
    node = node.parentElement;
  }
  return null;
}

async function waitForWizaElement(getElement, timeoutMs = WIZA_BATCH_ACTION_TIMEOUT_MS, intervalMs = 100) {
  const start = Date.now();
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const element = getElement();
    if (element) {
      return element;
    }
    await delay(intervalMs);
  }
  return null;
}

function setWizaTextareaValue(textarea, value) {
  if (!textarea) {
    return false;
  }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(textarea, value);
  } else {
    textarea.value = value;
  }
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  textarea.dispatchEvent(new Event('change', { bubbles: true }));
  return textarea.value === value;
}

function hasWizaNoResultsState() {
  const text = normalizeApolloText(document.body?.textContent || '');
  return /(?:no\s+(?:contacts?|results?|leads?)|0\s+(?:contacts?|results?|leads?))/i.test(text);
}

async function waitForWizaCompanySelectionCleared(previousSnapshot, timeoutMs = WIZA_BATCH_ACTION_TIMEOUT_MS) {
  const start = Date.now();
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const snapshot = getWizaCompanySelectionSnapshot();
    if (snapshot === '' || snapshot === null) {
      return true;
    }
    await delay(100);
  }
  const snapshot = getWizaCompanySelectionSnapshot();
  return snapshot === '' || snapshot === null;
}

async function waitForWizaCompanyClearControl(previousSnapshot, timeoutMs = WIZA_BATCH_ACTION_TIMEOUT_MS) {
  const start = Date.now();
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const snapshot = getWizaCompanySelectionSnapshot();
    const button = getWizaClearCompanyButton();
    const action = globalThis.WizaScraperHelpers?.getWizaCompanySelectionAction?.(
      snapshot,
      Boolean(button)
    ) || (snapshot === '' || snapshot === null
      ? 'already-clear'
      : button
        ? 'clear'
        : 'wait-for-clear');
    if (action === 'already-clear') {
      return { alreadyClear: true, button: null, snapshot };
    }
    if (action === 'clear') {
      return { alreadyClear: false, button, snapshot };
    }
    await delay(100);
  }
  return {
    alreadyClear: false,
    button: null,
    snapshot: getWizaCompanySelectionSnapshot() || previousSnapshot || null
  };
}

async function clearWizaCompanySelection() {
  const previousSnapshot = getWizaCompanySelectionSnapshot();
  const clearState = await waitForWizaCompanyClearControl(previousSnapshot);
  if (clearState.alreadyClear) {
    logWiza('BATCH_CLEAR_SKIP', {
      reason: 'already-clear',
      selectedCompanies: null
    });
    return { cleared: true, reason: 'already-clear' };
  }

  const button = clearState.button;
  if (!button) {
    logWiza('BATCH_CLEAR_FAILED', {
      reason: 'clear-button-not-found',
      selectedCompanies: clearState.snapshot || previousSnapshot || null
    }, 'warn');
    return { cleared: false, reason: 'clear-button-not-found' };
  }

  logWiza('BATCH_CLEAR_START', {
    control: button.matches('[data-clear]') ? 'data-clear' : 'clear-all',
    selectedCompanies: previousSnapshot || null
  });
  button.click();
  const cleared = await waitForWizaCompanySelectionCleared(previousSnapshot);
  logWiza(cleared ? 'BATCH_CLEAR_COMPLETE' : 'BATCH_CLEAR_FAILED', {
    selectedCompaniesBefore: previousSnapshot || null,
    selectedCompaniesAfter: getWizaCompanySelectionSnapshot()
  }, cleared ? 'log' : 'warn');
  return { cleared, reason: cleared ? 'cleared' : 'clear-timeout' };
}

async function waitForWizaBatchResultChange(previousState, timeoutMs = WIZA_BATCH_WAIT_TIMEOUT_MS, intervalMs = 120) {
  const start = Date.now();
  let transitionSeen = false;
  let lastStableKey = '';
  let stableSamples = 0;
  let lastState = previousState;

  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const state = getWizaResultsState();
    lastState = state;
    const countBecameKnown = previousState.displayedCount === null && state.displayedCount !== null;
    const countChanged = previousState.displayedCount !== null
      && state.displayedCount !== null
      && state.displayedCount !== previousState.displayedCount;
    const signatureChanged = Boolean(state.signature && state.signature !== previousState.signature);
    const zeroResults = state.displayedCount === 0 || (state.rowCount === 0 && hasWizaNoResultsState());
    const zeroSettled = zeroResults
      && previousState.displayedCount === 0
      && previousState.rowCount === 0
      && !getWizaBulkCompanyTextarea();
    if (countBecameKnown || countChanged || signatureChanged || zeroSettled) {
      transitionSeen = true;
    }

    if (transitionSeen) {
      const stableKey = JSON.stringify([state.rowCount, state.displayedCount, state.signature]);
      if (stableKey === lastStableKey) {
        stableSamples += 1;
      } else {
        stableSamples = 0;
        lastStableKey = stableKey;
      }
      if (stableSamples >= 2) {
        return { ready: true, state };
      }
    }
    await delay(intervalMs);
  }

  logWiza('BATCH_RESULT_WAIT_TIMEOUT', {
    previousRows: previousState.rowCount,
    currentRows: lastState.rowCount,
    previousDisplayedCount: previousState.displayedCount,
    currentDisplayedCount: lastState.displayedCount,
    timeoutMs
  }, 'warn');
  return { ready: false, state: lastState };
}

async function includeWizaCompanyBatch(companies, batchNumber, totalBatches) {
  const clear = await clearWizaCompanySelection();
  if (!clear.cleared) {
    return { included: false, reason: clear.reason };
  }

  const bulkButton = await waitForWizaElement(getWizaBulkCompanyButton);
  if (!bulkButton) {
    return { included: false, reason: 'bulk-company-button-not-found' };
  }

  const previousState = getWizaResultsState();
  logWiza('BATCH_BULK_OPEN', { batchNumber, totalBatches, companyCount: companies.length });
  bulkButton.click();

  const textarea = await waitForWizaElement(getWizaBulkCompanyTextarea);
  if (!textarea) {
    return { included: false, reason: 'bulk-company-textarea-not-found' };
  }
  const batchText = companies.join('\n');
  if (!setWizaTextareaValue(textarea, batchText)) {
    return { included: false, reason: 'bulk-company-textarea-value-not-set' };
  }

  const includeButton = await waitForWizaElement(getWizaIncludeButton);
  if (!includeButton) {
    return { included: false, reason: 'include-button-not-found' };
  }
  logWiza('BATCH_INCLUDE_CLICK', { batchNumber, totalBatches, companyCount: companies.length });
  includeButton.click();

  const result = await waitForWizaBatchResultChange(previousState);
  if (!result.ready) {
    return { included: false, reason: 'batch-results-timeout', state: result.state };
  }
  logWiza('BATCH_RESULTS_READY', {
    batchNumber,
    totalBatches,
    companyCount: companies.length,
    rowCount: result.state.rowCount,
    displayedCount: result.state.displayedCount
  });
  return { included: true, state: result.state };
}

async function includeWizaCompanyBatchWithRetry(companies, batchNumber, totalBatches) {
  let lastResult = { included: false, reason: 'batch-action-failed' };
  for (let attempt = 1; attempt <= WIZA_BATCH_RETRY_LIMIT && isScrapingActive; attempt += 1) {
    lastResult = await includeWizaCompanyBatch(companies, batchNumber, totalBatches);
    if (lastResult.included) {
      return lastResult;
    }
    if (attempt < WIZA_BATCH_RETRY_LIMIT && isScrapingActive) {
      logWiza('BATCH_RETRY', {
        batchNumber,
        totalBatches,
        attempt,
        nextAttempt: attempt + 1,
        reason: lastResult.reason
      }, 'warn');
      await delay(250);
    }
  }
  return lastResult;
}

function getWizaLoadButtons(size = null) {
  const expectedLabel = size === null
    ? null
    : (globalThis.WizaScraperHelpers?.getLoadButtonLabel?.(size) || `Load ${size} More`);
  return Array.from(document.querySelectorAll('button'))
    .filter(button => {
      const text = normalizeApolloText(button.textContent);
      const isLoadButton = globalThis.WizaScraperHelpers?.isLoadButtonLabel?.(text)
        || /^Load\s+\d+\s+More$/i.test(text);
      return isLoadButton
        && button.getAttribute('data-pc-name') !== 'pcdropdown'
        && !button.closest('[role="menu"], [data-pc-name="menu"], ul')
        && (!expectedLabel || text === expectedLabel);
    });
}

function getWizaLoadButton(size = null) {
  const buttons = getWizaLoadButtons(size);
  return buttons.find(isElementVisible) || buttons[0] || null;
}

function getWizaDropdownButton(loadButton) {
  const splitButton = loadButton?.closest('[data-pc-name="splitbutton"]');
  const scoped = splitButton?.querySelector('button[data-pc-name="pcdropdown"]');
  if (scoped && isElementVisible(scoped)) {
    return scoped;
  }
  return Array.from(document.querySelectorAll('button[data-pc-name="pcdropdown"]'))
    .find(button => isElementVisible(button)) || null;
}

function getWizaMenuOption(size) {
  const expectedLabel = globalThis.WizaScraperHelpers?.getLoadButtonLabel?.(size) || `Load ${size} More`;
  return Array.from(document.querySelectorAll('[role="menuitem"], [data-pc-section="menuitem"], li, button'))
    .filter(element => {
      if (element.getAttribute('data-pc-name') === 'pcbutton') {
        return false;
      }
      return normalizeApolloText(element.textContent) === expectedLabel && isElementVisible(element);
    })
    .sort((left, right) => {
      const leftMenu = left.closest('[role="menu"], [data-pc-name="menu"]') ? 0 : 1;
      const rightMenu = right.closest('[role="menu"], [data-pc-name="menu"]') ? 0 : 1;
      return leftMenu - rightMenu;
    })[0] || null;
}

async function waitForWizaLoadButton(size = null, timeoutMs = 5000, intervalMs = 100) {
  const start = Date.now();
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const button = getWizaLoadButton(size);
    if (button) {
      return button;
    }
    await delay(intervalMs);
  }
  return null;
}

async function revealWizaLoadButton(size, timeoutMs = WIZA_LOAD_BUTTON_WAIT_TIMEOUT_MS) {
  const start = Date.now();
  let scrollAttempts = 0;
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const button = getWizaLoadButton(size);
    if (button) {
      const metricsBefore = getWizaElementMetrics(button);
      logWiza('LOAD_BUTTON_FOUND', {
        selectedSize: size,
        label: normalizeApolloText(button.textContent),
        enabled: !isButtonDisabled(button),
        metrics: metricsBefore
      });

      if (!metricsBefore?.inViewport) {
        logWiza('SCROLL_TO_LOAD_BUTTON', {
          attempt: scrollAttempts + 1,
          before: metricsBefore
        });
        button.scrollIntoView?.({ block: 'center', inline: 'nearest' });
        await delay(120);
      }

      const metricsAfter = getWizaElementMetrics(button);
      logWiza('LOAD_BUTTON_READY', {
        selectedSize: size,
        visible: isElementVisible(button),
        enabled: !isButtonDisabled(button),
        metrics: metricsAfter
      });
      if (isElementVisible(button) && metricsAfter?.inViewport) {
        return button;
      }
    } else {
      const container = getWizaScrollContainer();
      logWiza('LOAD_BUTTON_SEARCH', {
        selectedSize: size,
        candidateCount: getWizaLoadButtons(size).length,
        scroll: getWizaScrollMetrics(container),
        windowScrollY: Math.round(window.scrollY || 0),
        scrollAttempt: scrollAttempts + 1
      });

      if (container && container.scrollHeight > container.clientHeight + 1) {
        container.scrollTop = container.scrollHeight;
        container.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
      window.scrollBy?.({ top: Math.max(300, Math.round(window.innerHeight * 0.75)), behavior: 'instant' });
      scrollAttempts += 1;
      await delay(120);
    }
  }
  return null;
}

async function waitForWizaMenuOption(size, timeoutMs = 3000, intervalMs = 80) {
  const start = Date.now();
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const option = getWizaMenuOption(size);
    if (option) {
      return option;
    }
    await delay(intervalMs);
  }
  return null;
}

function getWizaDisplayedCount() {
  const text = normalizeApolloText(document.body?.textContent || '');
  const match = text.match(/Viewing\s+(\d[\d,]*)\s+of\s+(\d[\d,]*)\s+contacts?/i);
  if (!match) {
    return null;
  }
  const count = Number.parseInt(match[1].replace(/,/g, ''), 10);
  return Number.isFinite(count) ? count : null;
}

function hasWizaExplicitNoMoreState() {
  const text = normalizeApolloText(document.body?.textContent || '');
  return /(?:no\s+more|all)\s+(?:contacts?|results?|leads?)|you(?:'|’)?ve\s+reached\s+the\s+end/i.test(text);
}

function hasWizaLoadedResults() {
  const state = getWizaResultsState();
  return state.rowCount > 0 || (state.displayedCount !== null && state.displayedCount > 0);
}

function getWizaResultsState() {
  const rows = getWizaRows().filter(isRowMeaningfullyLoaded);
  return {
    rowCount: rows.length,
    displayedCount: getWizaDisplayedCount(),
    signature: rows.map(getRowTextSignature).join('||')
  };
}

async function waitForWizaRowsToStabilize(maxWaitMs = 15000, intervalMs = 120) {
  const start = Date.now();
  let lastSignature = '';
  let stableSamples = 0;
  let lastState = getWizaResultsState();
  while (isScrapingActive && Date.now() - start < maxWaitMs) {
    const state = getWizaResultsState();
    lastState = state;
    if (state.displayedCount === 0 || (state.rowCount === 0 && hasWizaNoResultsState())) {
      return { ready: true, state, empty: true };
    }
    if (state.rowCount > 0 && state.signature && state.signature === lastSignature) {
      stableSamples += 1;
      if (stableSamples >= 2) {
        return { ready: true, state };
      }
    } else {
      stableSamples = 0;
      lastSignature = state.signature;
    }
    await delay(intervalMs);
  }
  return { ready: false, state: lastState };
}

async function chooseWizaLoadSize(size) {
  const normalizedSize = WIZA_LOAD_SIZE_OPTIONS.includes(Number(size)) ? Number(size) : 100;
  const currentButton = await revealWizaLoadButton(null);
  if (!currentButton || isButtonDisabled(currentButton)) {
    return null;
  }

  if (!getWizaElementMetrics(currentButton)?.inViewport) {
    currentButton.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    await delay(100);
  }

  const expectedLabel = globalThis.WizaScraperHelpers?.getLoadButtonLabel?.(normalizedSize)
    || `Load ${normalizedSize} More`;
  const currentLabel = normalizeApolloText(currentButton.textContent);
  const currentCount = globalThis.WizaScraperHelpers?.parseLoadButtonCount?.(currentLabel)
    || Number.parseInt(currentLabel.match(/^Load\s+(\d+)\s+More$/i)?.[1] || '', 10);
  const isRuntimeRemainder = Number.isInteger(currentCount)
    && currentCount > 0
    && !WIZA_LOAD_SIZE_OPTIONS.includes(currentCount);
  if (currentLabel === expectedLabel || isRuntimeRemainder) {
    return currentButton;
  }

  const dropdown = getWizaDropdownButton(currentButton);
  if (!dropdown) {
    logWiza('LOAD_SIZE_SELECTION_FAILED', {
      selectedSize: normalizedSize,
      reason: 'dropdown-not-found',
      currentLabel: normalizeApolloText(currentButton.textContent)
    }, 'warn');
    return null;
  }
  if (!isElementVisible(dropdown)) {
    dropdown.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    await delay(100);
  }
  dropdown.click();
  const option = await waitForWizaMenuOption(normalizedSize);
  if (!option) {
    logWiza('LOAD_SIZE_SELECTION_FAILED', {
      selectedSize: normalizedSize,
      reason: 'menu-option-not-found'
    }, 'warn');
    return null;
  }
  option.click();
  const selectedButton = await revealWizaLoadButton(null, 3000);
  logWiza('LOAD_SIZE_SELECTED', {
    selectedSize: normalizedSize,
    label: selectedButton ? normalizeApolloText(selectedButton.textContent) : null
  });
  return selectedButton;
}

async function clickWizaLoadMore(size) {
  const button = await chooseWizaLoadSize(size);
  const currentCandidate = button || getWizaLoadButton();
  if (!button || isButtonDisabled(button)) {
    const candidates = Array.from(document.querySelectorAll('button'))
      .map(candidate => normalizeApolloText(candidate.textContent))
      .filter(text => globalThis.WizaScraperHelpers?.isLoadButtonLabel?.(text)
        || /^Load\s+\d+\s+More$/i.test(text));
    const noMoreResults = !currentCandidate
      && !getWizaLoadButtons().length
      && (hasWizaExplicitNoMoreState() || hasWizaLoadedResults());
    return {
      clicked: false,
      reason: currentCandidate && isButtonDisabled(currentCandidate)
        ? 'load-button-disabled'
        : !button
        ? (getWizaLoadButtons().length
          ? 'load-button-not-ready'
          : noMoreResults ? 'no-more-results' : 'load-button-not-found')
        : 'load-button-disabled',
      candidates
    };
  }
  const before = getWizaResultsState();
  logWiza('LOAD_CLICK', {
    selectedSize: size,
    label: normalizeApolloText(button.textContent),
    renderedRowsBefore: before.rowCount,
    displayedCountBefore: before.displayedCount,
    metrics: getWizaElementMetrics(button)
  });
  button.click();
  return { clicked: true };
}

async function collectWizaRows(maxWaitMs = 30000) {
  const entries = new Map();
  const scrollContainer = getWizaScrollContainer();
  const start = Date.now();
  let lastEntrySignature = '';
  let stableBottomSamples = 0;
  let stagnantScrollSamples = 0;

  logWiza('SCROLL_BEFORE', {
    purpose: 'collect-rendered-rows',
    containerFound: Boolean(scrollContainer),
    scroll: getWizaScrollMetrics(scrollContainer)
  });

  const collectRenderedRows = () => {
    getWizaRows()
      .filter(isRowMeaningfullyLoaded)
      .forEach(row => {
        const rowIndex = row.getAttribute('data-p-index') || row.getAttribute('data-index');
        const rowId = generateRowId(row);
        const entryKey = rowIndex !== null && rowIndex !== '' ? `index:${rowIndex}` : `row:${rowId}`;
        if (!entries.has(entryKey)) {
          entries.set(entryKey, {
            data: getWizaRowBasicData(row),
            rowId
          });
        }
      });
  };

  while (isScrapingActive && Date.now() - start < maxWaitMs) {
    collectRenderedRows();
    if (!scrollContainer || scrollContainer.scrollHeight <= scrollContainer.clientHeight + 1) {
      break;
    }

    const maxScrollTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
    const currentScrollTop = scrollContainer.scrollTop;
    const entrySignature = Array.from(entries.keys()).join('|');
    const atBottom = currentScrollTop >= maxScrollTop - 1;

    if (atBottom) {
      if (entrySignature === lastEntrySignature) {
        stableBottomSamples += 1;
      } else {
        stableBottomSamples = 0;
      }
      lastEntrySignature = entrySignature;
      if (stableBottomSamples >= 3) {
        break;
      }
      await delay(160);
      continue;
    }

    const step = Math.max(scrollContainer.clientHeight * 0.7, 240);
    const nextScrollTop = Math.min(maxScrollTop, currentScrollTop + step);
    if (nextScrollTop <= currentScrollTop) {
      stagnantScrollSamples += 1;
      if (stagnantScrollSamples >= 3) {
        break;
      }
      await delay(160);
      continue;
    }

    stagnantScrollSamples = 0;
    scrollContainer.scrollTop = nextScrollTop;
    scrollContainer.dispatchEvent(new Event('scroll', { bubbles: true }));
    logWiza('SCROLL_STEP', {
      purpose: 'collect-rendered-rows',
      from: Math.round(currentScrollTop),
      to: Math.round(nextScrollTop),
      scroll: getWizaScrollMetrics(scrollContainer),
      collectedRows: entries.size
    });
    await delay(180);
  }

  logWiza('SCROLL_AFTER', {
    purpose: 'collect-rendered-rows',
    collectedRows: entries.size,
    scroll: getWizaScrollMetrics(scrollContainer)
  });
  return Array.from(entries.values());
}

async function waitForWizaLoadResult(previousState, timeoutMs = 20000, intervalMs = 120) {
  const start = Date.now();
  let lastSignature = '';
  let stableSamples = 0;
  while (isScrapingActive && Date.now() - start < timeoutMs) {
    const state = getWizaResultsState();
    const countIncreased = state.displayedCount !== null
      && previousState.displayedCount !== null
      && state.displayedCount > previousState.displayedCount;
    const signatureChanged = Boolean(state.signature && state.signature !== previousState.signature);
    if (countIncreased || signatureChanged) {
      if (state.signature === lastSignature) {
        stableSamples += 1;
        if (stableSamples >= 2) {
          logWiza('LOAD_SUCCESS', {
            previousRows: previousState.rowCount,
            currentRows: state.rowCount,
            addedRows: Math.max(0, state.rowCount - previousState.rowCount),
            previousDisplayedCount: previousState.displayedCount,
            currentDisplayedCount: state.displayedCount
          });
          return { ready: true, state };
        }
      } else {
        stableSamples = 0;
        lastSignature = state.signature;
      }
    }
    await delay(intervalMs);
  }
  const state = getWizaResultsState();
  logWiza('LOAD_WAIT_TIMEOUT', {
    previousRows: previousState.rowCount,
    currentRows: state.rowCount,
    previousDisplayedCount: previousState.displayedCount,
    currentDisplayedCount: state.displayedCount,
    timeoutMs
  }, 'warn');
  return { ready: false, state };
}

async function emitWizaRows(entries) {
  const pageBatch = [];
  const realtimeBatch = [];
  for (const entry of entries) {
    if (!isScrapingActive || scrapedRowIds.has(entry.rowId)) {
      continue;
    }
    scrapedRowIds.add(entry.rowId);
    pageBatch.push(entry.data);
    totalRowsScraped += 1;
    realtimeBatch.push({
      __row_id: entry.rowId,
      __cid: currentCid,
      ...mapRowKeysForRealtime(entry.data),
      __source_site: 'wiza',
      __wiza_load_size: wizaLoadSize
    });
  }

  if (pageBatch.length) {
    try {
      await chrome.runtime.sendMessage({ type: 'scrapedDataBatch', data: pageBatch });
      console.log(`[WIZA] Sent batch of ${pageBatch.length} rows`);
    } catch (error) {
      console.warn('[WIZA] Failed to send scraped batch:', error);
    }
  }
  if (scrapeMode === 'realtime' && realtimeBatch.length) {
    dispatchRealtimeBatch(currentCid, realtimeBatch);
  }
  return pageBatch.length;
}

async function startWizaScraping(options = {}) {
  const {
    batchMode = false,
    batchNumber = 0,
    totalBatches = 0
  } = options;
  if (!batchMode || !wizaSessionId) {
    wizaSessionId = `wiza-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
  wizaBatchNumber = batchMode ? batchNumber : 0;
  logWiza('START', {
    selectedSize: wizaLoadSize,
    mode: scrapeMode,
    cid: currentCid || null,
    batchNumber: batchMode ? batchNumber : null,
    totalBatches: batchMode ? totalBatches : null
  });
  if (!batchMode) {
    isScrapeLoopRunning = true;
  }
  startSecurityChallengeObserver();

  let outcome = { completed: false, reason: 'wiza-scrape-incomplete' };

  try {
    const initialReady = await waitForWizaRowsToStabilize();
    if (!initialReady.ready) {
      scrapeStopReason = 'wiza-initial-rows-timeout';
      logWiza('STOP', {
        reason: scrapeStopReason,
        renderedRows: initialReady.state?.rowCount || 0,
        displayedCount: initialReady.state?.displayedCount || null
      }, 'warn');
      isScrapingActive = false;
      outcome = { completed: false, reason: scrapeStopReason };
      return outcome;
    }

    if (initialReady.empty || initialReady.state.rowCount === 0) {
      scrapeStopReason = 'wiza-empty-batch';
      logWiza('BATCH_EMPTY', {
        batchNumber: batchMode ? batchNumber : null,
        totalBatches: batchMode ? totalBatches : null,
        displayedCount: initialReady.state.displayedCount
      });
      outcome = { completed: true, reason: scrapeStopReason };
      if (!batchMode) {
        isScrapingActive = false;
      }
      return outcome;
    }

    let previousState = initialReady.state;
    const initialEntries = await collectWizaRows();
    logWiza('INITIAL_ROWS_READY', {
      renderedRows: previousState.rowCount,
      collectedRows: initialEntries.length,
      displayedCount: previousState.displayedCount
    });
    await emitWizaRows(initialEntries);

    let loadAttempts = 0;
    while (isScrapingActive) {
      const load = await clickWizaLoadMore(wizaLoadSize);
      if (!load.clicked) {
        scrapeStopReason = load.reason === 'load-button-disabled'
          ? 'wiza-load-button-disabled'
          : load.reason === 'no-more-results'
            ? 'wiza-no-more-results'
            : `wiza-${load.reason}`;
        logWiza('STOP', {
          reason: scrapeStopReason,
          detail: load.reason,
          selectedSize: wizaLoadSize,
          renderedRows: previousState.rowCount,
          totalRowsScraped,
          candidates: load.candidates || []
        }, scrapeStopReason === 'wiza-no-more-results' || scrapeStopReason === 'wiza-load-button-disabled' ? 'log' : 'warn');
        const completed = load.reason === 'no-more-results' || load.reason === 'load-button-disabled';
        outcome = { completed, reason: scrapeStopReason };
        if (!completed || !batchMode) {
          isScrapingActive = false;
        }
        break;
      }

      const result = await waitForWizaLoadResult(previousState);
      logWiza('LOAD_WAIT', {
        ready: result.ready,
        previousRows: previousState.rowCount,
        currentRows: result.state.rowCount,
        previousDisplayedCount: previousState.displayedCount,
        currentDisplayedCount: result.state.displayedCount,
        selectedSize: wizaLoadSize
      });
      if (!result.ready) {
        if (!isScrapingActive) {
          break;
        }
        loadAttempts += 1;
        if (loadAttempts < 3) {
          logWiza('LOAD_RETRY', {
            attempt: loadAttempts,
            previousRows: previousState.rowCount,
            currentRows: result.state.rowCount,
            selectedSize: wizaLoadSize
          }, 'warn');
          continue;
        }
        scrapeStopReason = 'wiza-load-timeout';
        logWiza('STOP', {
          reason: scrapeStopReason,
          attempts: loadAttempts,
          renderedRows: result.state.rowCount,
          totalRowsScraped
        }, 'warn');
        isScrapingActive = false;
        outcome = { completed: false, reason: scrapeStopReason };
        break;
      }

      loadAttempts = 0;

      const loadedRows = await collectWizaRows();
      const emittedCount = await emitWizaRows(loadedRows);
      if (!emittedCount && result.state.displayedCount <= (previousState.displayedCount || 0)) {
        const noMoreResults = hasWizaExplicitNoMoreState()
          || (!getWizaLoadButtons().length && hasWizaLoadedResults());
        scrapeStopReason = noMoreResults ? 'wiza-no-more-results' : 'wiza-no-new-rows';
        logWiza('STOP', {
          reason: scrapeStopReason,
          renderedRows: result.state.rowCount,
          totalRowsScraped,
          displayedCount: result.state.displayedCount,
          previousDisplayedCount: previousState.displayedCount
        }, noMoreResults ? 'log' : 'warn');
        const completed = noMoreResults;
        if (!completed || !batchMode) {
          isScrapingActive = false;
        }
        outcome = { completed, reason: scrapeStopReason };
        break;
      }
      previousState = getWizaResultsState();
    }
  } catch (error) {
    console.error('[WIZA] Error during scraping:', error);
    scrapeStopReason = 'wiza-scrape-error';
    logWiza('STOP', { reason: scrapeStopReason, error: error?.message || String(error) }, 'error');
    isScrapingActive = false;
    outcome = { completed: false, reason: scrapeStopReason };
  } finally {
    if (!batchMode) {
      isScrapeLoopRunning = false;
    }
    if (!batchMode && !isScrapingActive) {
      const completedRows = totalRowsScraped;
      logWiza('COMPLETE', { reason: scrapeStopReason, totalRowsScraped: completedRows });
      cleanupMemory();
      console.log(`[WIZA] Scraping stopped (${scrapeStopReason}), memory cleaned`);
    }
  }
  return outcome;
}

async function startWizaBatchScraping() {
  const run = wizaBatchRun;
  if (!run || !run.batches.length) {
    return startWizaScraping();
  }

  wizaSessionId = `wiza-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  isScrapeLoopRunning = true;
  startSecurityChallengeObserver();
  logWiza('BATCH_RUN_START', {
    totalBatches: run.batches.length,
    totalCompanies: run.batches.reduce((total, batch) => total + batch.length, 0)
  });
  run.completedBatches = 0;

  try {
    for (let index = 0; index < run.batches.length && isScrapingActive; index += 1) {
      const batchNumber = index + 1;
      const companies = run.batches[index];
      run.batchIndex = index;
      wizaBatchNumber = batchNumber;

      logWiza('BATCH_START', {
        batchNumber,
        totalBatches: run.batches.length,
        companyCount: companies.length
      });

      const included = await includeWizaCompanyBatchWithRetry(companies, batchNumber, run.batches.length);
      if (!included.included) {
        if (!isScrapingActive) {
          break;
        }
        scrapeStopReason = `wiza-batch-${included.reason}`;
        logWiza('STOP', {
          reason: scrapeStopReason,
          batchNumber,
          totalBatches: run.batches.length
        }, 'warn');
        try {
          await chrome.runtime.sendMessage({
            type: 'error',
            message: `Wiza batch ${batchNumber}/${run.batches.length} stopped: ${included.reason}.`
          });
        } catch (error) {
          console.warn('[WIZA] Failed to report batch failure:', error);
        }
        isScrapingActive = false;
        break;
      }

      const result = await startWizaScraping({
        batchMode: true,
        batchNumber,
        totalBatches: run.batches.length
      });
      if (!result.completed) {
        if (!isScrapingActive) {
          break;
        }
        scrapeStopReason = result.reason || 'wiza-batch-incomplete';
        isScrapingActive = false;
        break;
      }

      // Give a user stop message queued during the final row emission a chance
      // to land before the controller starts the next company batch.
      await delay(0);
      if (!isScrapingActive) {
        break;
      }

      logWiza('BATCH_COMPLETE', {
        batchNumber,
        totalBatches: run.batches.length,
        reason: result.reason,
        totalRowsScraped
      });
      run.completedBatches = batchNumber;
    }

    if (isScrapingActive && run.batchIndex === run.batches.length - 1) {
      scrapeStopReason = 'wiza-batches-complete';
      isScrapingActive = false;
    }
  } catch (error) {
    console.error('[WIZA] Error during company batch run:', error);
    scrapeStopReason = 'wiza-batch-run-error';
    isScrapingActive = false;
    try {
      await chrome.runtime.sendMessage({
        type: 'error',
        message: `Wiza company batch run stopped: ${error?.message || String(error)}`
      });
    } catch (sendError) {
      console.warn('[WIZA] Failed to report batch-run error:', sendError);
    }
  } finally {
    isScrapeLoopRunning = false;
    if (!isScrapingActive) {
      const completedRows = totalRowsScraped;
      cleanupMemory();
      logWiza('COMPLETE', {
        reason: scrapeStopReason,
        totalBatches: run.batches.length,
        completedBatches: run.completedBatches || 0,
        totalRowsScraped: completedRows
      });
      console.log(`[WIZA] Company batch run stopped (${scrapeStopReason}), memory cleaned`);
    }
    wizaBatchRun = null;
    wizaBatchNumber = 0;
  }
}

function getSeamlessExpectedPageRowCount() {
  const renderedText = normalizeSeamlessText(document.body?.textContent || '');
  const rangeMatch = renderedText.match(/Showing\s+(\d+)\s*-\s*(\d+)\s+of\s+(\d+)/i);
  if (!rangeMatch) {
    return null;
  }
  const start = parseInt(rangeMatch[1], 10);
  const end = parseInt(rangeMatch[2], 10);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
    return null;
  }
  return end - start + 1;
}

async function collectSeamlessPageEntries(maxWaitMs = 12000) {
  const expectedCount = getSeamlessExpectedPageRowCount();
  const scrollContainer = document.querySelector(SEAMLESS_SCROLL_CONTAINER_SELECTOR);
  const entries = new Map();
  const startTime = Date.now();
  const originalScrollTop = scrollContainer?.scrollTop || 0;
  let stagnantScrollSamples = 0;
  let lastEntrySignature = '';
  let stableSamplesAtBottom = 0;
  let reachedStableEnd = false;

  const collectRenderedRows = () => {
    getSeamlessRows()
      .filter(isRowMeaningfullyLoaded)
      .forEach(row => {
        const rowIndex = row.getAttribute('data-index');
        const rowId = generateRowId(row);
        const entryKey = rowIndex !== null ? `index:${rowIndex}` : `row:${rowId}`;
        if (!entries.has(entryKey)) {
          entries.set(entryKey, {
            data: getSeamlessRowBasicData(row),
            rowId
          });
        }
      });
  };

  try {
    while (Date.now() - startTime < maxWaitMs) {
      collectRenderedRows();

      if (!scrollContainer || scrollContainer.scrollHeight <= scrollContainer.clientHeight + 1) {
        reachedStableEnd = true;
        break;
      }

      const maxScrollTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
      const currentScrollTop = scrollContainer.scrollTop;
      const entrySignature = Array.from(entries.keys()).sort().join('|');
      const atBottom = currentScrollTop >= maxScrollTop - 1;

      if (entrySignature === lastEntrySignature && atBottom) {
        stableSamplesAtBottom += 1;
      } else if (entrySignature !== lastEntrySignature) {
        stableSamplesAtBottom = 0;
      }
      lastEntrySignature = entrySignature;

      // Virtualized rows can mount asynchronously after the scroll position reaches
      // the bottom. Keep sampling the bottom render before declaring the page incomplete.
      if (atBottom) {
        if (stableSamplesAtBottom >= 4) {
          reachedStableEnd = true;
          break;
        }
        await delay(180);
        continue;
      }

      const step = Math.max(scrollContainer.clientHeight * 0.6, 180);
      const nextScrollTop = Math.min(maxScrollTop, currentScrollTop + step);
      if (nextScrollTop <= currentScrollTop) {
        stagnantScrollSamples += 1;
        if (stagnantScrollSamples >= 3) {
          break;
        }
        await delay(180);
        continue;
      }

      stagnantScrollSamples = 0;
      scrollContainer.scrollTop = nextScrollTop;
      scrollContainer.dispatchEvent(new Event('scroll', { bubbles: true }));
      await delay(180);
    }
  } finally {
    if (scrollContainer && scrollContainer.scrollTop !== originalScrollTop) {
      scrollContainer.scrollTop = originalScrollTop;
      scrollContainer.dispatchEvent(new Event('scroll', { bubbles: true }));
    }
  }

  // Seamless's "Showing X - Y" range is a display window, not a reliable
  // count of selectable contacts. A page can display 50 while Select All
  // reports 49. Completion is therefore based on reaching a stable end of
  // the virtualized table, not on matching the displayed range.
  const complete = reachedStableEnd && entries.size > 0;
  return {
    entries: Array.from(entries.values()),
    expectedCount,
    complete,
    reachedStableEnd
  };
}

// Wait for a specific row to finish rendering its content/links
async function waitForRowReady(row, maxWaitMs = 5000) {
  const start = Date.now();
  let last = '';
  let stable = 0;
  while (Date.now() - start < maxWaitMs) {
    const text = getRowTextSignature(row);
    const rowReady = isRowMeaningfullyLoaded(row);
    const linksPresent = getActiveRowCells(row).some(cell => cell.querySelector('a[href]'));
    if (rowReady && text === last) {
      stable += 1;
      if (stable >= 2) return true;
    } else {
      stable = 0;
      last = text;
    }
    if (rowReady && linksPresent && stable >= 1) return true;
    await delay(200);
  }
  return isRowMeaningfullyLoaded(row);
}

async function waitForResultsChange(
  previousState,
  {
    expectedPage = null,
    timeoutMs = 15000,
    intervalMs = 100,
    allowUnchangedIdle = false
  } = {}
) {
  const start = Date.now();
  let lastStableSignature = '';
  let stableSamples = 0;
  let sawBusyState = previousState.tableBusy === true;

  while (Date.now() - start < timeoutMs) {
    const state = getResultsState();
    if (state.tableBusy === true) {
      sawBusyState = true;
      stableSamples = 0;
      lastStableSignature = '';
      await delay(intervalMs);
      continue;
    }

    const pageChanged = state.page !== null && previousState.page !== null && state.page !== previousState.page;
    const expectedPageReached = expectedPage !== null && state.page === expectedPage;
    const rowsChanged = state.firstRowSignature && state.firstRowSignature !== previousState.firstRowSignature;
    const signatureChanged = state.signature && state.signature !== previousState.signature;
    // Apollo can update the page control before it finishes replacing the
    // rows. Treat the expected page, a changed first row, or a changed table
    // signature as transition evidence, then require two stable samples.
    const transitionDetected = expectedPageReached || pageChanged || rowsChanged || signatureChanged;
    const stableAfterTransition = transitionDetected && state.rowCount > 0;
    const refreshCompletedWithoutChange = allowUnchangedIdle
      && sawBusyState
      && state.rowCount > 0
      && state.signature;

    if (stableAfterTransition || refreshCompletedWithoutChange) {
      if (state.signature && state.signature === lastStableSignature) {
        stableSamples += 1;
        if (stableSamples >= 2) {
          return { ready: true, state };
        }
      } else {
        stableSamples = 0;
        lastStableSignature = state.signature;
      }
    } else {
      stableSamples = 0;
      lastStableSignature = state.signature;
    }

    await delay(intervalMs);
  }

  return { ready: false, state: getResultsState() };
}

// Pagination has a stricter contract than an exclusion refresh: Apollo may
// update its page control before replacing the old rows. Do not accept the
// transition until the expected page has a new, stable row signature.
async function waitForNextPageReady(previousState, expectedPage, timeoutMs = 30000, intervalMs = 100) {
  const start = Date.now();
  let lastSignature = '';
  let stableSamples = 0;
  let lastState = getResultsState();

  while (Date.now() - start < timeoutMs) {
    const state = getResultsState();
    lastState = state;
    const expectedPageReached = state.page === expectedPage;
    const rowsChanged = Boolean(state.signature && state.signature !== previousState.signature);
    const candidateReady = expectedPageReached
      && state.tableBusy !== true
      && state.rowCount > 0
      && rowsChanged;

    if (candidateReady && state.signature === lastSignature) {
      stableSamples += 1;
      if (stableSamples >= 2) {
        return { ready: true, state };
      }
    } else {
      stableSamples = 0;
      lastSignature = state.signature;
    }

    await delay(intervalMs);
  }

  return { ready: false, state: lastState };
}

async function waitForNextPageButton(timeoutMs = isSeamlessScrape() ? 5000 : 2000, intervalMs = 100) {
  const start = Date.now();
  const seamless = isSeamlessScrape();
  const selector = seamless
    ? `${SEAMLESS_NEXT_BUTTON_SELECTOR} or ${SEAMLESS_PAGINATION_BUTTON_SELECTOR} with text=Next`
    : 'button[aria-label="Next"]';
  let lastProbeSignature = '';

  console.log(`[PAGINATION] Waiting for ${seamless ? 'Seamless' : 'Apollo'} Next button: selector=${selector}, timeoutMs=${timeoutMs}`);

  while (Date.now() - start < timeoutMs) {
    const buttons = seamless
      ? getSeamlessNextButtons()
      : Array.from(document.querySelectorAll(selector));
    const button = buttons[0] || null;
    const tableBusy = getActiveTableBusyState();
    const nativeDisabled = button ? Boolean(button.disabled) : null;
    const ariaDisabled = button?.getAttribute('aria-disabled') ?? null;
    const disabled = button ? isButtonDisabled(button) : null;
    const probeSignature = [
      buttons.length,
      nativeDisabled,
      ariaDisabled,
      disabled,
      tableBusy,
      button?.textContent?.trim() || '',
      seamless ? Array.from(document.querySelectorAll('button'))
        .filter(candidate => normalizeSeamlessText(candidate.textContent).toLowerCase().includes('next'))
        .map(candidate => `${candidate.textContent.trim()}::${candidate.className}`)
        .join(',') : ''
    ].join('|');

    if (probeSignature !== lastProbeSignature) {
      lastProbeSignature = probeSignature;
      const nextLikeButtons = seamless
        ? Array.from(document.querySelectorAll('button'))
          .filter(candidate => normalizeSeamlessText(candidate.textContent).toLowerCase().includes('next'))
          .map(candidate => `{text="${candidate.textContent.trim()}",class="${candidate.className}"}`)
          .join(',') || 'none'
        : 'n/a';
      console.log(`[PAGINATION] Next button probe: found=${Boolean(button)}, count=${buttons.length}, disabled=${disabled}, nativeDisabled=${nativeDisabled}, ariaDisabled=${ariaDisabled}, tableBusy=${tableBusy}, text="${button?.textContent?.trim() || ''}", nextLikeButtons=${nextLikeButtons}`);
    }

    if (button && tableBusy !== true && !disabled) {
      console.log(`[PAGINATION] Next button ready after ${formatElapsedTime(getNowMs() - start)}: selector=${selector}`);
      return button;
    }
    await delay(intervalMs);
  }

  const finalButtons = seamless
    ? getSeamlessNextButtons()
    : Array.from(document.querySelectorAll(selector));
  const finalButton = finalButtons[0] || null;
  const finalNextLikeButtons = seamless
    ? Array.from(document.querySelectorAll('button'))
      .filter(candidate => normalizeSeamlessText(candidate.textContent).toLowerCase().includes('next'))
      .map(candidate => `{text="${candidate.textContent.trim()}",class="${candidate.className}"}`)
      .join(',') || 'none'
    : 'n/a';
  console.warn(`[PAGINATION] Next button wait timed out after ${formatElapsedTime(getNowMs() - start)}: selector=${selector}, found=${Boolean(finalButton)}, count=${finalButtons.length}, disabled=${finalButton ? isButtonDisabled(finalButton) : null}, nativeDisabled=${finalButton ? Boolean(finalButton.disabled) : null}, ariaDisabled=${finalButton?.getAttribute('aria-disabled') ?? null}, tableBusy=${getActiveTableBusyState()}, nextLikeButtons=${finalNextLikeButtons}`);
  return null;
}

function isButtonDisabled(button) {
  if (!button) {
    return true;
  }
  if (button.disabled) {
    return true;
  }
  const ariaDisabled = button.getAttribute('aria-disabled');
  return ariaDisabled === 'true';
}

async function waitForButtonEnabled(button, timeoutMs = 4000, intervalMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (!isButtonDisabled(button)) {
      return true;
    }
    await delay(intervalMs);
  }
  return !isButtonDisabled(button);
}

async function waitForSecondExcludeSaveButton(timeoutMs = 8000, intervalMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const buttons = Array.from(document.querySelectorAll('button')).filter(button => {
      const text = (button.textContent || '').replace(/\s+/g, ' ').trim();
      return text === 'Save and Search' && isElementVisible(button);
    });
    if (buttons.length > 1) {
      return buttons[1];
    }
    await delay(intervalMs);
  }
  return null;
}

async function runStopAndExclude() {
  if (stopAndExcludeInFlight) {
    return;
  }

  if (isSeamlessScrape() || isSeamlessSearchPage()) {
    console.log('Skipping exclude processing because the active site is Seamless.');
    stopAndExcludeRequested = false;
    if (!isScrapingActive) {
      cleanupMemory();
    }
    return false;
  }

  stopAndExcludeInFlight = true;
  try {
    const success = await processExcludes();
    if (!success) {
      const msg = 'Exclude process failed. Make sure the exclude text area is open, then try again.';
      console.warn(msg);
      try {
        chrome.runtime.sendMessage({ type: 'error', message: msg });
      } catch (error) {
        console.warn('Unable to notify popup about exclude failure:', error);
      }
    }
  } finally {
    stopAndExcludeRequested = false;
    stopAndExcludeInFlight = false;
    if (!isScrapingActive) {
      cleanupMemory();
    }
  }
}

async function startScraping() {
  if (isWizaScrape()) {
    return wizaBatchRun ? startWizaBatchScraping() : startWizaScraping();
  }
  console.log(`Starting scraping iteration ${scrapeIteration}...`);
  isScrapeLoopRunning = true;
  startSecurityChallengeObserver();
  const seamless = isSeamlessScrape();
  
  try {
    while (isScrapingActive && (seamless || currentPage <= maxPages)) {
      // Halt if Apollo presents an Access Denied modal/content
      if (isAccessDeniedPresent()) {
        const msg = 'Access Denied detected on page. Scraping has been stopped to prevent further actions. Please resolve the block before retrying.';
        console.log(msg);
        scrapeStopReason = 'access-denied';
        isScrapingActive = false;
        showScrapingStoppedWarning(msg);
        try { await chrome.runtime.sendMessage({ type: 'error', message: msg }); } catch (e) {}
        return;
      }

      if (isSecurityChallengeActive()) {
        handleSecurityChallengeDetected();
        return;
      }
      const domPage = getCurrentPageFromPagination();
      if (domPage !== null) {
        currentPage = domPage;
      }
      console.log(`[PAGE] Pagination page=${domPage === null ? 'unknown' : domPage}, currentPage=${currentPage}, pageLimit=${seamless ? 'unlimited' : maxPages}`);
      const pageTimingPage = currentPage;
      const pageTimingStart = getNowMs();

      // Wait for rows to finish rendering to avoid empty columns (lighter, faster)
      const pageStability = await waitForRowsToStabilize();
      const pageStable = pageStability.ready;
      if (!pageStable) {
        console.warn(`[ROWS] Table did not become stable before the timeout; stopping instead of scraping potentially stale rows. state=${JSON.stringify(summarizeResultsState(pageStability.state, { expectedPage: currentPage }))}`);
        scrapeStopReason = 'rows-stabilization-timeout';
        isScrapingActive = false;
        break;
      }
      const seamlessPage = seamless ? await collectSeamlessPageEntries() : null;
      if (seamlessPage && !seamlessPage.complete) {
        const msg = `Seamless page ${currentPage} could not be fully scanned: collected ${seamlessPage.entries.length} rows before the table reached a stable end. Scraping stopped without emitting partial page data.`;
        console.warn(msg);
        scrapeStopReason = 'seamless-page-incomplete';
        isScrapingActive = false;
        try { await chrome.runtime.sendMessage({ type: 'error', message: msg }); } catch (e) {}
        break;
      }
      const rows = seamless
        ? seamlessPage.entries
        : getActiveRows().filter(isRowMeaningfullyLoaded);
      console.log(`Processing page ${currentPage}, found ${rows.length} rows. Total scraped so far: ${totalRowsScraped}`);

      if (!rows.length) {
        console.warn(`No ${seamless ? 'Seamless' : 'Apollo'} rows detected; stopping instead of paginating an invalid or unloaded table.`);
        scrapeStopReason = 'no-rows';
        isScrapingActive = false;
        break;
      }
      
      // Process all rows in current page immediately
      const pageBatch = [];
      const realtimeBatch = [];
      let autoExcludeTriggered = false;
      let autoExcludeCompanyKey = '';
      const keywordTiming = {
        elapsedMs: 0,
        cacheHits: 0,
        popovers: 0,
        popoverTimeouts: 0
      };
      for (const rowEntry of rows) {
        if (!isScrapingActive) {
          console.log('Scraping stopped by user');
          return;
        }

        const row = seamless ? null : rowEntry;

        // Row limit check removed - scraping will continue without limit
        /* 
        // Check if we've reached the maximum row limit
        if (totalRowsScraped >= MAX_ROWS_LIMIT) {
          console.log(`Reached maximum row limit of ${MAX_ROWS_LIMIT}. Stopping scraping.`);
          const warningMsg = `Scraping has been stopped after reaching the maximum limit of ${MAX_ROWS_LIMIT} rows. This helps prevent excessive data collection and potential rate limiting.`;
          showScrapingStoppedWarning(warningMsg);
          try {
            chrome.runtime.sendMessage({ type: 'error', message: warningMsg });
          } catch (e) {
            console.log('Failed to notify popup about row limit:', e);
          }
          isScrapingActive = false;
          return;
        }
        */

        // Ensure row content is ready only if page was not fully stable
        if (!pageStable) {
          await waitForRowReady(row, 1200);
        }
        
        const basicData = seamless ? rowEntry.data : getRowBasicData(row);
        const rowId = seamless ? rowEntry.rowId : generateRowId(row);
        if (!seamless) {
          const keywordResult = await enrichCompanyKeywords(row, basicData);
          keywordTiming.elapsedMs += keywordResult?.elapsedMs || 0;
          keywordTiming.cacheHits += keywordResult?.cacheHit ? 1 : 0;
          keywordTiming.popovers += keywordResult?.popoverAttempted ? 1 : 0;
          keywordTiming.popoverTimeouts += keywordResult?.popoverAttempted && !keywordResult?.popoverResolved ? 1 : 0;
        }
        
        // Check if this row is already in the cache
        if (!scrapedRowIds.has(rowId)) {
          scrapedRowIds.add(rowId);
          if (!seamless) {
            collectWebsitesForExcludes(basicData);
            const companyLead = countLeadForCompany(basicData);
            collectCompanyWebsiteForExcludes(basicData, companyLead.companyKey);
            if (autoExcludeEnabled && companyLead.count >= autoExcludeLimit) {
              autoExcludeTriggered = true;
              autoExcludeCompanyKey = companyLead.companyKey;
            }
          }
          pageBatch.push(basicData);
          totalRowsScraped++; // Increment total row counter
          const realtimeRow = {
            __row_id: rowId,
            __cid: currentCid,
            ...mapRowKeysForRealtime(basicData)
          };
          realtimeBatch.push(realtimeRow);
          if (totalRowsScraped % 100 === 0) {
            console.log(`Total rows scraped: ${totalRowsScraped}`);
          }

          if (autoExcludeTriggered) {
            console.log(`Company ${autoExcludeCompanyKey} reached the automatic limit of ${autoExcludeLimit} leads.`);
            break;
          }
        }
      }
      // Send in one batch to reduce message overhead
      if (pageBatch.length) {
        try {
          await chrome.runtime.sendMessage({
            type: 'scrapedDataBatch',
            data: pageBatch
          });
          console.log(`Sent batch of ${pageBatch.length} rows`);
        } catch (error) {
          console.log('Error sending batch data:', error);
        }
      }
      
      if (scrapeMode === 'realtime' && realtimeBatch.length) {
        dispatchRealtimeBatch(currentCid, realtimeBatch);
      }

      console.log(`[TIMING] Page ${pageTimingPage} processed in ${formatElapsedTime(getNowMs() - pageTimingStart)} (${rows.length} rows scanned, ${pageBatch.length} new rows, stable=${pageStable ? 'yes' : 'no'}, mode=${scrapeMode}, keywords=${formatElapsedTime(keywordTiming.elapsedMs)}, popovers=${keywordTiming.popovers}, keyword-timeouts=${keywordTiming.popoverTimeouts}, keyword-cache-hits=${keywordTiming.cacheHits})`);

      if (autoExcludeTriggered) {
        console.log(`Automatically stopping and excluding after ${autoExcludeLimit} leads for ${autoExcludeCompanyKey}.`);
        const excludeSuccess = await processExcludes(autoExcludeCompanyKey);

        if (!excludeSuccess) {
          console.warn('Automatic exclude process failed; stopping scraping so the lead limit is not exceeded repeatedly.');
          scrapeStopReason = 'auto-exclude-failed';
          isScrapingActive = false;
          break;
        }

        scrapeIteration++;
        currentPage = 1;
        console.log(`Automatic exclusion completed; resuming scraping at iteration ${scrapeIteration}.`);
        continue;
      }
      
      // Check if we've reached the last page (based on DOM page monitoring)
      if (!seamless && currentPage >= maxPages) {
        console.log('Reached last page, processing excludes...');
        const excludeSuccess = await processExcludes();

        if (excludeSuccess && stopAndExcludeRequested) {
          stopAndExcludeRequested = false;
        }
        
        if (!excludeSuccess) {
          console.log('Exclude process failed, stopping scraping');
          scrapeStopReason = 'exclude-failed';
          isScrapingActive = false;
          break;
        }
        
        // Start new iteration only if exclude process was successful
        console.log(`Starting iteration ${scrapeIteration + 1}...`);
        scrapeIteration++;
        currentPage = 1; // reset our counter; DOM will resync on next loop
        
        // Check if scraping was stopped during exclude process
        if (!isScrapingActive) {
          console.log('Scraping stopped by user during exclude process');
          break;
        }
        continue;
      }
      
      // Only move to next page if we're not on the last page and scraping is still active
      if ((seamless || currentPage < maxPages) && isScrapingActive) {
        console.log('Moving to next page...');
        const previousState = getResultsState();
        const navigationStart = getNowMs();
        const nextButton = await waitForNextPageButton();
        
        if (nextButton && !isButtonDisabled(nextButton)) {
          console.log(`[PAGINATION] Clicking enabled Next button: currentPage=${currentPage}, href=${window.location.href}`);
          nextButton.click();
          currentPage++;
          console.log(`[PAGINATION] Next click dispatched: expectedPage=${currentPage}, href=${window.location.href}`);

          const expectedPage = currentPage;
          const pageLoad = await waitForNextPageReady(previousState, expectedPage);

          if (!pageLoad.ready) {
            scrapeStopReason = 'pagination-timeout';
            console.warn(`[PAGINATION] Stopping after no confirmed new stable page. state=${JSON.stringify(summarizeResultsState(pageLoad.state, { expectedPage, previousState }))}`);
            isScrapingActive = false;
            break;
          }
          console.log(`[TIMING] Pagination ${previousState.page ?? currentPage - 1}→${pageLoad.state.page ?? currentPage} completed in ${formatElapsedTime(getNowMs() - navigationStart)} (ready=yes, busy=${pageLoad.state.tableBusy === true ? 'yes' : 'no'}, rows=${pageLoad.state.rowCount}, rows-changed=yes)`);
        } else {
          console.warn(`[PAGINATION] Next button unavailable after readiness wait: currentPage=${currentPage}, pageLimit=${seamless ? 'unlimited' : maxPages}, href=${window.location.href}`);
          scrapeStopReason = 'next-button-unavailable';
          isScrapingActive = false;
          break;
        }
      }
    }
  } catch (error) {
    console.error('Error during scraping:', error);
    scrapeStopReason = 'scrape-error';
    isScrapingActive = false;
  } finally {
    isScrapeLoopRunning = false;
    if (stopAndExcludeRequested) {
      await runStopAndExclude();
    } else if (!isScrapingActive) {
      cleanupMemory();
      console.log(`Scraping stopped (${scrapeStopReason}), memory cleaned`);
    }
  }
}

async function processExcludes(companyKey = '') {
  console.log('Processing excludes...');
  
  try {
    // Get all website URLs from scraped data
    const companyWebsites = companyKey ? companyWebsitesByCompany.get(companyKey) : null;
    const uniqueWebsites = companyWebsites
      ? Array.from(companyWebsites)
      : Array.from(collectedWebsites);

    if (companyKey && !uniqueWebsites.length) {
      console.error(`No website was found for company ${companyKey}; automatic exclusion cannot continue safely.`);
      return false;
    }
    
    console.log(`Processing ${uniqueWebsites.length} unique websites for exclusion${companyKey ? ` for ${companyKey}` : ''}`);
    
    // Apollo's generated classes change; identify the field by its semantic label.
    const excludeTextArea = findExcludeTextArea();
    
    if (excludeTextArea) {
      console.log('Found exclude text area, appending websites...');
      
      // Get existing content
      const existingContent = excludeTextArea.value;
      
      // Prepare new content
      const websitesText = uniqueWebsites.join('\n');
      
      // Combine existing and new content
      const newContent = existingContent 
        ? existingContent.trim() + '\n' + websitesText 
        : websitesText;
      
      // Set the combined content
      const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (valueSetter) {
        valueSetter.call(excludeTextArea, newContent);
      } else {
        excludeTextArea.value = newContent;
      }
      
      // Move cursor to end
      excludeTextArea.selectionStart = excludeTextArea.selectionEnd = excludeTextArea.value.length;
      
      // Trigger input events
      excludeTextArea.dispatchEvent(new Event('input', { bubbles: true }));
      excludeTextArea.dispatchEvent(new Event('change', { bubbles: true }));
      
      // Find and click save button
      const element = await waitForSecondExcludeSaveButton(8000, 200);
      
      if (element) {
        if (isButtonDisabled(element)) {
          await waitForButtonEnabled(element, 4000, 200);
        }
        console.log('Found save button, clicking...');
        const previousState = getResultsState();
        const refreshStart = getNowMs();
        element.click();
        
        // Apollo refreshes the result table asynchronously after saving. Wait
        // for a real page or row change instead of pausing for a fixed 10s.
        console.log('Waiting for exclusion results to refresh...');
        const refresh = await waitForResultsChange(previousState, {
          timeoutMs: 10000,
          intervalMs: 100,
          allowUnchangedIdle: true
        });
        if (!refresh.ready) {
          console.warn('Timed out waiting for exclusion results to refresh; continuing with the next iteration.');
        }
        console.log(`[TIMING] Exclusion refresh completed in ${formatElapsedTime(getNowMs() - refreshStart)} (ready=${refresh.ready ? 'yes' : 'no'}, page=${refresh.state.page ?? 'unknown'}, rows=${refresh.state.rowCount})`);
        
        // Clean up memory after save
        cleanupMemory({ preserveSessionState: true });
        
        console.log('Save completed and memory cleaned, proceeding to next iteration');
        return true;
      } else {
        console.error('Save and Search button not found');
        return false;
      }
    } else {
      console.error('Exclude text area not found');
      return false;
    }
  } catch (error) {
    console.error('Error during exclude process:', error);
    return false;
  }
}

// Add cleanup function
function cleanupMemory(options = {}) {
  const {
    preserveSessionState = false,
    resetSecurityChallengeState = true
  } = options;
  console.log('Starting memory cleanup...');
  
  // Clear the data cache
  scrapedRowIds.clear();
  collectedWebsites.clear();
  companyKeywordsByCompany.clear();
  apolloColumnIndexCache.clear();
  realtimeQueue.length = 0;
  realtimeFlushInFlight = false;
  if (realtimeRetryHandle) {
    clearTimeout(realtimeRetryHandle);
    realtimeRetryHandle = null;
  }
  
  // Clear any global references
  lastHoveredElement = null;
  if (!preserveSessionState) {
    scrapeMode = 'realtime';
    currentCid = '';
    totalRowsScraped = 0; // Reset row count when not preserving session state
    companyLeadCounts = new Map();
    companyWebsitesByCompany = new Map();
    activeScrapeSite = 'apollo';
  }
  realtimeErrorNotified = false;
  stopSecurityChallengeObserver();
  if (resetSecurityChallengeState) {
    securityChallengeNotified = false;
  }
  
  // Force garbage collection if possible
  if (window.gc) {
    window.gc();
  }
  
  // Clear event listeners that might have been left
  document.removeEventListener('mouseover', mouseOverHandler);
  document.removeEventListener('mouseout', mouseOutHandler);
  document.removeEventListener('click', clickHandler, true);
  
  // Remove any leftover styles
  const style = document.getElementById('highlight-style');
  if (style) {
    style.remove();
  }
  
  console.log('Memory cleanup completed');

  if (!isScrapingActive) {
    try {
      chrome.runtime.sendMessage({ type: 'scrapeStopped' });
    } catch (error) {
      console.log('Failed to notify popup about scrape stop:', error);
    }
  }
}

// Add cleanup on extension unload
window.addEventListener('unload', () => {
  cleanupMemory();
});

// Test-only hooks are enabled only by isolated local fixture tests. The flag
// is not present in normal extension pages, so production behavior is unchanged.
if (globalThis.__WIZA_SCRAPER_TEST__) {
  globalThis.__WizaScraperTestHooks = Object.freeze({
    getWizaLocationFilterButton,
    getWizaLocationSearchInput,
    findWizaLocationOption,
    selectWizaLocation,
    applyWizaLocationFilters,
    applyWizaLocationFiltersWithRetry,
    getWizaCompanySearchInput,
    getWizaCompanyFilterScope,
    getWizaCompanySelectionSnapshot,
    getWizaClearCompanyButton,
    waitForWizaCompanyClearControl,
    clearWizaCompanySelection,
    includeWizaCompanyBatch,
    includeWizaCompanyBatchWithRetry,
    startWizaBatchScraping,
    setWizaBatchRun(batches) {
      wizaBatchRun = { batches, batchIndex: -1 };
    },
    setWizaTestState({ activeSite = 'wiza', mode = 'save' } = {}) {
      activeScrapeSite = activeSite;
      scrapeMode = mode;
    },
    setWizaScrapeActive(value) {
      isScrapingActive = Boolean(value);
    }
  });
}
