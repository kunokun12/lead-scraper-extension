(function attachWizaScraperHelpers(global) {
  const LOAD_SIZES = Object.freeze([25, 50, 75, 100]);
  const COMPANY_BATCH_SIZE = 1000;
  const LINKEDIN_PROFILE_REGEX = /^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/in\//i;
  const LINKEDIN_COMPANY_REGEX = /^https?:\/\/(?:[a-z]+\.)?linkedin\.com\/(?:company|school|showcase)\//i;
  const SOCIAL_HOSTS = new Set([
    'facebook.com',
    'instagram.com',
    'tiktok.com',
    'twitter.com',
    'x.com',
    'youtube.com'
  ]);

  function normalizeLoadSize(value, fallback = 100) {
    const parsed = Number.parseInt(value, 10);
    return LOAD_SIZES.includes(parsed) ? parsed : fallback;
  }

  function normalizeText(value) {
    return String(value || '')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeCompanyList(rawList) {
    return String(rawList || '')
      .split(/\r?\n/)
      .map(value => value.trim())
      .filter(Boolean);
  }

  function splitCompanyList(rawList, batchSize = COMPANY_BATCH_SIZE) {
    const normalizedBatchSize = Number.parseInt(batchSize, 10);
    const size = Number.isInteger(normalizedBatchSize) && normalizedBatchSize > 0
      ? normalizedBatchSize
      : COMPANY_BATCH_SIZE;
    const companies = Array.isArray(rawList)
      ? rawList.map(value => String(value || '').trim()).filter(Boolean)
      : normalizeCompanyList(rawList);
    const batches = [];
    for (let index = 0; index < companies.length; index += size) {
      batches.push(companies.slice(index, index + size));
    }
    return batches;
  }

  function splitLocationList(rawList) {
    const values = Array.isArray(rawList)
      ? rawList
      : String(rawList || '').split(/[\r\n,]+/);
    const locations = [];
    const seen = new Set();
    for (const value of values) {
      const location = normalizeText(value);
      const key = location.toLocaleLowerCase();
      if (!location || seen.has(key)) {
        continue;
      }
      seen.add(key);
      locations.push(location);
    }
    return locations;
  }

  function findWizaCompanySearchInput(root, isVisible = () => true) {
    if (!root?.querySelectorAll) {
      return null;
    }
    const candidates = Array.from(root.querySelectorAll('input'))
      .filter(input => {
        const marker = [
          input.getAttribute?.('aria-placeholder'),
          input.getAttribute?.('placeholder'),
          input.getAttribute?.('aria-label')
        ].filter(Boolean).join(' ');
        return /search\s+by\s+name\s+or\s+domain/i.test(marker);
      });
    return candidates.find(isVisible) || candidates[0] || null;
  }

  function findWizaCompanyFilterScope(root, isVisible = () => true) {
    const input = findWizaCompanySearchInput(root, isVisible);
    const tags = input?.closest?.('[data-tags]');
    if (!tags) {
      return null;
    }

    // Wiza renders several multiselects with the same search placeholder.
    // Resolve the nearest parent of this exact tags element so another
    // filter's clear button or selected labels cannot leak into this scope.
    const boundary = root.body || root.documentElement || null;
    let node = tags.parentElement;
    while (node && node !== boundary) {
      if (node.querySelector?.('[data-tags]') === tags) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }

  function getWizaCompanySelectionSnapshot(root, isVisible = () => true) {
    const scope = findWizaCompanyFilterScope(root, isVisible);
    if (!scope) {
      return null;
    }
    const tags = scope.querySelector('[data-tags]');
    return normalizeText(tags?.textContent || '');
  }

  function findWizaClearCompanyButton(root, isVisible = () => true) {
    const scope = findWizaCompanyFilterScope(root, isVisible);
    if (!scope) {
      return null;
    }

    const clearAll = Array.from(scope.querySelectorAll('button'))
      .find(button => normalizeText(button.textContent).toLowerCase() === 'clear all');
    if (clearAll && isVisible(clearAll)) {
      return clearAll;
    }

    return Array.from(scope.querySelectorAll('[data-clear]'))
      .find(element => isVisible(element)) || null;
  }

  function getWizaCompanySelectionAction(snapshot, clearControlAvailable = false) {
    if (!normalizeText(snapshot)) {
      return 'already-clear';
    }
    return clearControlAvailable ? 'clear' : 'wait-for-clear';
  }

  function normalizeUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      return '';
    }
    try {
      const parsed = new URL(trimmed);
      parsed.search = '';
      parsed.hash = '';
      let normalized = parsed.href;
      if (normalized.endsWith('/')) {
        normalized = normalized.slice(0, -1);
      }
      return normalized;
    } catch (error) {
      return trimmed;
    }
  }

  function getHost(url) {
    try {
      return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch (error) {
      return '';
    }
  }

  function classifyUrls(urls) {
    const result = {
      linkedinPeople: [],
      linkedinCompany: [],
      websites: [],
      social: []
    };
    const seen = new Set();

    for (const rawUrl of Array.isArray(urls) ? urls : []) {
      const normalized = normalizeUrl(rawUrl);
      if (!/^https?:\/\//i.test(normalized)) {
        continue;
      }
      const key = normalized.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      if (LINKEDIN_PROFILE_REGEX.test(normalized)) {
        result.linkedinPeople.push(normalized);
        continue;
      }
      if (LINKEDIN_COMPANY_REGEX.test(normalized)) {
        result.linkedinCompany.push(normalized);
        continue;
      }
      if (SOCIAL_HOSTS.has(getHost(normalized))) {
        result.social.push(normalized);
        continue;
      }
      result.websites.push(normalized);
    }

    return result;
  }

  function isWizaUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl || '');
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      return host === 'wiza.co' && /^\/app(?:\/|$)/i.test(parsed.pathname);
    } catch (error) {
      return false;
    }
  }

  function getLoadButtonLabel(size) {
    return `Load ${normalizeLoadSize(size)} More`;
  }

  function parseLoadButtonCount(value) {
    const match = normalizeText(value).match(/^Load\s+(\d+)\s+More$/i);
    if (!match) {
      return null;
    }
    const count = Number.parseInt(match[1], 10);
    return Number.isInteger(count) && count > 0 ? count : null;
  }

  function isLoadButtonLabel(value) {
    return parseLoadButtonCount(value) !== null;
  }

  global.WizaScraperHelpers = Object.freeze({
    LOAD_SIZES,
    COMPANY_BATCH_SIZE,
    normalizeLoadSize,
    normalizeText,
    normalizeCompanyList,
    splitCompanyList,
    splitLocationList,
    findWizaCompanySearchInput,
    findWizaCompanyFilterScope,
    getWizaCompanySelectionSnapshot,
    findWizaClearCompanyButton,
    getWizaCompanySelectionAction,
    normalizeUrl,
    classifyUrls,
    isWizaUrl,
    getLoadButtonLabel,
    parseLoadButtonCount,
    isLoadButtonLabel
  });
})(globalThis);
