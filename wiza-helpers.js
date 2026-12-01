(function attachWizaScraperHelpers(global) {
  const LOAD_SIZES = Object.freeze([25, 50, 75, 100]);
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
    normalizeLoadSize,
    normalizeText,
    normalizeUrl,
    classifyUrls,
    isWizaUrl,
    getLoadButtonLabel,
    parseLoadButtonCount,
    isLoadButtonLabel
  });
})(globalThis);
