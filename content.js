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
    case 'startScraping':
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
      scrapeMode = message.mode === 'realtime' ? 'realtime' : 'save';
      currentCid = typeof message.cid === 'string' ? message.cid.trim() : '';
      scrapedRowIds.clear();
      collectedWebsites.clear();
      companyKeywordsByCompany.clear();
      apolloColumnIndexCache.clear();
      realtimeErrorNotified = false;
      totalRowsScraped = 0; // Reset total row count for new session
      scrapeStopReason = 'running';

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
      startScraping();
      sendResponse({ ok: true, started: true });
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
    // Store the button selector with aria-label="Next"
    nextButtonSelector = 'button[aria-label="Next"]';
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
    const texts = Array.from(row.querySelectorAll(APOLLO_CELL_SELECTOR))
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

function getRowTextSignature(row) {
  return Array.from(row.querySelectorAll(APOLLO_CELL_SELECTOR))
    .map(cell => cell.textContent.trim().replace(/\s+/g, ' '))
    .join('|');
}

function getMeaningfulCellCount(row) {
  return Array.from(row.querySelectorAll(APOLLO_CELL_SELECTOR))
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
  return row.querySelectorAll(`${APOLLO_CELL_SELECTOR} a[href]`).length > 0;
}

function getCurrentPageFromPagination() {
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
  const rows = getApolloRows();
  const meaningfulRows = rows.filter(isRowMeaningfullyLoaded);
  return {
    page: getCurrentPageFromPagination(),
    rowCount: meaningfulRows.length,
    firstRowSignature: meaningfulRows.length ? getRowTextSignature(meaningfulRows[0]) : '',
    signature: meaningfulRows.map(getRowTextSignature).join('||'),
    tableBusy: getApolloTableBusyState()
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

// Wait for a specific row to finish rendering its content/links
async function waitForRowReady(row, maxWaitMs = 5000) {
  const start = Date.now();
  let last = '';
  let stable = 0;
  while (Date.now() - start < maxWaitMs) {
    const text = getRowTextSignature(row);
    const rowReady = isRowMeaningfullyLoaded(row);
    const linksPresent = row.querySelectorAll(`${APOLLO_CELL_SELECTOR} a[href]`).length > 0;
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

async function waitForNextPageButton(timeoutMs = 2000, intervalMs = 100) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const button = document.querySelector('button[aria-label="Next"]');
    if (button && getApolloTableBusyState() !== true) {
      return button;
    }
    await delay(intervalMs);
  }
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
  console.log(`Starting scraping iteration ${scrapeIteration}...`);
  isScrapeLoopRunning = true;
  startSecurityChallengeObserver();
  
  try {
    while (isScrapingActive && currentPage <= maxPages) {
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
      console.log(`[PAGE] Pagination page=${domPage === null ? 'unknown' : domPage}, currentPage=${currentPage}, maxPages=${maxPages}`);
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
      const rows = getApolloRows().filter(isRowMeaningfullyLoaded);
      console.log(`Processing page ${currentPage}, found ${rows.length} rows. Total scraped so far: ${totalRowsScraped}`);

      if (!rows.length) {
        console.warn('No Apollo rows detected; stopping instead of paginating an invalid or unloaded table.');
        scrapeStopReason = 'no-rows';
        isScrapingActive = false;
        break;
      }
      
      // Process all rows in current page immediately
      const pageBatch = [];
      const realtimeBatch = [];
      const keywordTiming = {
        elapsedMs: 0,
        cacheHits: 0,
        popovers: 0,
        popoverTimeouts: 0
      };
      for (const row of rows) {
        if (!isScrapingActive) {
          console.log('Scraping stopped by user');
          return;
        }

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
        
        const basicData = getRowBasicData(row);
        const keywordResult = await enrichCompanyKeywords(row, basicData);
        keywordTiming.elapsedMs += keywordResult?.elapsedMs || 0;
        keywordTiming.cacheHits += keywordResult?.cacheHit ? 1 : 0;
        keywordTiming.popovers += keywordResult?.popoverAttempted ? 1 : 0;
        keywordTiming.popoverTimeouts += keywordResult?.popoverAttempted && !keywordResult?.popoverResolved ? 1 : 0;
        const rowId = generateRowId(row);
        
        // Check if this row is already in the cache
        if (!scrapedRowIds.has(rowId)) {
          scrapedRowIds.add(rowId);
          collectWebsitesForExcludes(basicData);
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
      
      // Check if we've reached the last page (based on DOM page monitoring)
      if (currentPage >= maxPages) {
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
      if (currentPage < maxPages && isScrapingActive) {
        console.log('Moving to next page...');
        const previousState = getResultsState();
        const navigationStart = getNowMs();
        const nextButton = await waitForNextPageButton();
        
        if (nextButton && !isButtonDisabled(nextButton)) {
          console.log('Found next button, clicking...');
          nextButton.click();
          currentPage++;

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
          console.log('Next button not found or disabled, stopping scraping');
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

async function processExcludes() {
  console.log('Processing excludes...');
  
  try {
    // Get all website URLs from scraped data
    const uniqueWebsites = Array.from(collectedWebsites);
    
    console.log(`Processing ${uniqueWebsites.length} unique websites for exclusion`);
    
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
