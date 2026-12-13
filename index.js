document.addEventListener('DOMContentLoaded', () => {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const stopExcludeBtn = document.getElementById('stopExcludeBtn');
    const maxPagesInput = document.getElementById('maxPages');
    const autoExcludeEnabledInput = document.getElementById('autoExcludeEnabled');
    const autoExcludeLimitInput = document.getElementById('autoExcludeLimit');
    const wizaLoadSizeInput = document.getElementById('wizaLoadSize');
    const saveCSVBtn = document.getElementById('saveCSVBtn');
    const clearTableBtn = document.getElementById('clearTableBtn');
    const cidInput = document.getElementById('cidInput');
    const wizaCompanyListField = document.getElementById('wizaCompanyListField');
    const wizaCompanyListInput = document.getElementById('wizaCompanyList');
    const wizaMiscField = document.getElementById('wizaMiscField');
    const wizaLocationListInput = document.getElementById('wizaLocationList');
    const wizaLocationInputStartButton = document.getElementById('wizaLocationInputStartButton');
    const wizaLocationInputStatus = document.getElementById('wizaLocationInputStatus');
    const mainTabButton = document.getElementById('mainTabButton');
    const miscTabButton = document.getElementById('miscTabButton');
    const mainTabPanel = document.getElementById('mainTabPanel');
    const miscTabPanel = document.getElementById('miscTabPanel');
    const resultsStatus = document.getElementById('resultsStatus');
    const themeToggle = document.getElementById('themeToggle');
    const activeTabLabel = document.getElementById('activeTabLabel');
    const modeHint = document.getElementById('modeHint');
    const modeRadios = document.querySelectorAll('input[name="runMode"]');
    let activeToolbarTab = 'main';
    let columnNames = {};
    let currentCid = '';
    let currentMode = 'realtime';
    let currentDataKeys = [];
    let currentDisplayHeaders = [];
    let exportRows = [];
    let totalReceivedRows = 0;
    let scrapeTabId = null;
    let zoomedScrapeTabId = null;
    let originalScrapeZoom = null;
    const MAX_RENDERED_ROWS = 300;
    const DEFAULT_THEME = 'dark';
    const DEFAULT_MAX_PAGES = 100;
    const DEFAULT_MODE = 'realtime';
    const DEFAULT_AUTO_EXCLUDE_ENABLED = true;
    const DEFAULT_AUTO_EXCLUDE_LIMIT = 150;
    const DEFAULT_WIZA_LOAD_SIZE = 100;
    const WIZA_LOAD_SIZES = [25, 50, 75, 100];
    const SCRAPE_ZOOM_LEVEL = 0.25;
    const APOLLO_TAB_PATTERN = /^https:\/\/app\.apollo\.io\//i;
    const SEAMLESS_TAB_PATTERN = /^https:\/\/(?:login\.)?seamless\.ai\/search\/contacts(?:[/?#]|$)/i;
    const WIZA_TAB_PATTERN = /^https:\/\/(?:www\.)?wiza\.co\/app(?:[/?#]|$)/i;

    try {
        const queryTabId = Number.parseInt(new URLSearchParams(window.location.search).get('tabId') || '', 10);
        if (Number.isInteger(queryTabId)) {
            scrapeTabId = queryTabId;
        }
    } catch (error) {
        console.warn('Unable to read tabId from query string:', error);
    }

    function setSelectedMode(mode) {
        const resolvedMode = mode === 'save' ? 'save' : 'realtime';
        const radio = document.querySelector(`input[name="runMode"][value="${resolvedMode}"]`);
        if (radio) {
            radio.checked = true;
        }
    }

    function normalizeAutoExcludeLimit(value) {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) && parsed >= 1 ? parsed : DEFAULT_AUTO_EXCLUDE_LIMIT;
    }

    function normalizeWizaLoadSize(value) {
        const parsed = Number.parseInt(value, 10);
        return WIZA_LOAD_SIZES.includes(parsed) ? parsed : DEFAULT_WIZA_LOAD_SIZE;
    }

    function setToolbarTab(tab) {
        const showMisc = tab === 'misc' && miscTabButton && !miscTabButton.hidden;
        activeToolbarTab = showMisc ? 'misc' : 'main';
        if (mainTabButton) {
            mainTabButton.setAttribute('aria-selected', String(!showMisc));
        }
        if (miscTabButton) {
            miscTabButton.setAttribute('aria-selected', String(showMisc));
        }
        if (mainTabPanel) {
            mainTabPanel.hidden = showMisc;
        }
        if (miscTabPanel) {
            miscTabPanel.hidden = !showMisc;
        }
    }

    chrome.storage.local.get([
        'columnNames',
        'themePreference',
        'lastMaxPages',
        'runModePreference',
        'autoExcludeEnabled',
        'autoExcludeLimit',
        'lastWizaLoadSize',
        'lastWizaLocationList'
    ], result => {
        if (result.columnNames) {
            columnNames = result.columnNames;
            refreshDisplayHeaders();
        }
        if (result.lastMaxPages) {
            maxPagesInput.value = result.lastMaxPages;
        } else {
            maxPagesInput.value = String(DEFAULT_MAX_PAGES);
        }
        autoExcludeEnabledInput.checked = typeof result.autoExcludeEnabled === 'boolean'
            ? result.autoExcludeEnabled
            : DEFAULT_AUTO_EXCLUDE_ENABLED;
        autoExcludeLimitInput.value = String(normalizeAutoExcludeLimit(result.autoExcludeLimit));
        wizaLoadSizeInput.value = String(normalizeWizaLoadSize(result.lastWizaLoadSize));
        if (wizaLocationListInput && typeof result.lastWizaLocationList === 'string') {
            wizaLocationListInput.value = result.lastWizaLocationList;
        }
        setSelectedMode(result.runModePreference || DEFAULT_MODE);
        applyTheme(result.themePreference || DEFAULT_THEME);
        updateModeState();
    });

    function sanitizeCid(rawValue) {
        return (rawValue || '').replace(/[^a-zA-Z0-9_-]/g, '_');
    }

    function formatDateForFilename(date = new Date()) {
        const pad = num => String(num).padStart(2, '0');
        return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    }

    function buildFileName(cidValue, filterCodes = []) {
        const safeCid = sanitizeCid(cidValue) || 'scrape';
        const normalizedCodes = Array.isArray(filterCodes)
            ? filterCodes
                .map(code => String(code || '').trim().toUpperCase())
                .filter(Boolean)
            : [];
        const filterSuffix = normalizedCodes.length ? `__REQ-${normalizedCodes.join('-')}` : '';
        return `${safeCid}_${formatDateForFilename()}${filterSuffix}.csv`;
    }

    async function getApolloFilterCodesForFilename() {
        try {
            const tab = await resolveScrapeTab();
            if (!tab?.id) {
                return [];
            }

            if (isWizaTab(tab) || isSeamlessTab(tab)) {
                return [];
            }

            await injectContentScript(tab.id);
            const response = await chrome.tabs.sendMessage(tab.id, {
                action: 'getActiveFilterCodes'
            });

            if (!response?.ok || !Array.isArray(response.codes)) {
                return [];
            }

            return response.codes;
        } catch (error) {
            console.warn('Unable to detect Apollo filter codes for filename:', error);
            return [];
        }
    }

    function refreshDisplayHeaders() {
        if (!currentDataKeys.length) {
            currentDisplayHeaders = [];
            return;
        }
        currentDisplayHeaders = currentDataKeys.map(key => columnNames[key] || key);
    }

    function updateResultsStatus() {
        const renderedRows = document.getElementById('resultsBody').children.length;
        const bufferedRows = exportRows.length;

        if (bufferedRows === 0 && totalReceivedRows === 0) {
            resultsStatus.textContent = '';
            return;
        }

        const totalRows = Math.max(bufferedRows, totalReceivedRows);
        const hiddenRows = Math.max(0, totalRows - renderedRows);
        resultsStatus.textContent = hiddenRows > 0
            ? `Showing ${renderedRows} of ${totalRows} rows. All ${bufferedRows} buffered rows are available for CSV export.`
            : `Showing ${renderedRows} rows.`;
    }

    function getSelectedMode() {
        const selected = Array.from(modeRadios).find(radio => radio.checked);
        return selected ? selected.value : 'realtime';
    }

    function applyTheme(theme) {
        const resolvedTheme = theme === 'light' ? 'light' : 'dark';
        document.documentElement.dataset.theme = resolvedTheme;
        themeToggle.textContent = resolvedTheme === 'dark' ? 'Switch To Light Mode' : 'Switch To Dark Mode';
    }

    function updateModeState() {
        currentMode = getSelectedMode();
        const isRealtime = currentMode === 'realtime';
        saveCSVBtn.disabled = isRealtime;
        saveCSVBtn.title = isRealtime ? 'Switch to Save CSV mode to export buffered rows.' : '';
        if (modeHint) {
            modeHint.textContent = isRealtime
                ? 'Rows are buffered during this session even in realtime mode.'
                : 'Save CSV mode is selected and will be remembered next time.';
        }
        chrome.storage.local.set({ runModePreference: currentMode });
        updateResultsStatus();
    }

    modeRadios.forEach(radio => radio.addEventListener('change', updateModeState));
    updateModeState();

    themeToggle.addEventListener('click', () => {
        const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        applyTheme(nextTheme);
        chrome.storage.local.set({ themePreference: nextTheme });
    });

    maxPagesInput.addEventListener('change', () => {
        const value = Math.max(1, Number.parseInt(maxPagesInput.value || DEFAULT_MAX_PAGES, 10) || DEFAULT_MAX_PAGES);
        maxPagesInput.value = String(value);
        chrome.storage.local.set({ lastMaxPages: String(value) });
    });

    autoExcludeEnabledInput.addEventListener('change', () => {
        chrome.storage.local.set({ autoExcludeEnabled: autoExcludeEnabledInput.checked });
    });

    autoExcludeLimitInput.addEventListener('change', () => {
        const value = normalizeAutoExcludeLimit(autoExcludeLimitInput.value);
        autoExcludeLimitInput.value = String(value);
        chrome.storage.local.set({ autoExcludeLimit: value });
    });

    wizaLoadSizeInput.addEventListener('change', () => {
        const value = normalizeWizaLoadSize(wizaLoadSizeInput.value);
        wizaLoadSizeInput.value = String(value);
        chrome.storage.local.set({ lastWizaLoadSize: value });
    });

    wizaLocationListInput?.addEventListener('change', () => {
        chrome.storage.local.set({ lastWizaLocationList: wizaLocationListInput.value });
    });

    async function startWizaLocationInput() {
        const rawLocations = wizaLocationListInput?.value || '';
        if (!rawLocations.trim()) {
            if (wizaLocationInputStatus) {
                wizaLocationInputStatus.textContent = 'Enter at least one location first.';
            }
            wizaLocationListInput?.focus();
            return;
        }

        const button = wizaLocationInputStartButton;
        if (button) {
            button.disabled = true;
            button.textContent = 'Inputting Locations...';
        }
        if (wizaLocationInputStatus) {
            wizaLocationInputStatus.textContent = 'Waiting for Wiza location results...';
        }

        try {
            const tab = await resolveScrapeTab();
            if (!tab || !isWizaTab(tab)) {
                throw new Error('Open a Wiza app tab before inputting locations.');
            }
            await injectContentScript(tab.id);
            const response = await chrome.tabs.sendMessage(tab.id, {
                action: 'inputWizaLocations',
                wizaLocationList: rawLocations
            });
            if (!response?.ok || !response.applied) {
                throw new Error(response?.message || response?.error || 'Wiza location input failed.');
            }
            if (wizaLocationInputStatus) {
                wizaLocationInputStatus.textContent = `Inputted ${response.selected || 0} location${response.selected === 1 ? '' : 's'} into Wiza.`;
            }
        } catch (error) {
            console.error('Error inputting Wiza locations:', error);
            if (wizaLocationInputStatus) {
                wizaLocationInputStatus.textContent = error?.message || 'Wiza location input failed.';
            }
        } finally {
            if (button) {
                button.disabled = false;
                button.textContent = 'Start Inputting Locations';
            }
        }
    }

    wizaLocationInputStartButton?.addEventListener('click', startWizaLocationInput);

    mainTabButton?.addEventListener('click', () => setToolbarTab('main'));
    miscTabButton?.addEventListener('click', () => setToolbarTab('misc'));
    setToolbarTab('main');

    function createHeaderCell(key) {
        const th = document.createElement('th');
        const nameSpan = document.createElement('span');
        nameSpan.className = 'column-name';
        nameSpan.textContent = columnNames[key] || key;

        const actionsSpan = document.createElement('span');
        actionsSpan.className = 'column-actions';

        const editBtn = document.createElement('span');
        editBtn.className = 'edit-column';
        editBtn.textContent = 'Edit';
        editBtn.onclick = () => {
            const input = document.createElement('input');
            input.className = 'column-input';
            input.value = nameSpan.textContent;

            input.onblur = () => {
                columnNames[key] = input.value;
                nameSpan.textContent = input.value;
                refreshDisplayHeaders();
                th.replaceChild(nameSpan, input);
                th.appendChild(actionsSpan);
                chrome.storage.local.set({ columnNames });
            };

            input.onkeydown = e => {
                if (e.key === 'Enter') {
                    input.blur();
                }
            };

            th.replaceChild(input, nameSpan);
            th.removeChild(actionsSpan);
            input.focus();
        };

        const deleteBtn = document.createElement('span');
        deleteBtn.className = 'delete-column';
        deleteBtn.textContent = 'Close';
        deleteBtn.title = 'Delete column';
        deleteBtn.onclick = () => {
            if (!confirm(`Are you sure you want to delete the column "${nameSpan.textContent}"?`)) {
                return;
            }
            const table = document.getElementById('resultsTable');
            const columnIndex = Array.from(th.parentElement.children).indexOf(th);
            th.remove();

            const rows = table.getElementsByTagName('tr');
            Array.from(rows).forEach(row => {
                const cells = row.getElementsByTagName('td');
                if (cells[columnIndex]) {
                    cells[columnIndex].remove();
                }
            });

            const position = currentDataKeys.indexOf(key);
            if (position !== -1) {
                currentDataKeys.splice(position, 1);
                refreshDisplayHeaders();
            }
            delete columnNames[key];
            chrome.storage.local.set({ columnNames });
        };

        actionsSpan.appendChild(editBtn);
        actionsSpan.appendChild(deleteBtn);

        th.appendChild(nameSpan);
        th.appendChild(actionsSpan);
        return th;
    }

    function normaliseCellValue(value) {
        if (value === undefined || value === null) {
            return '';
        }
        if (typeof value === 'object') {
            try {
                return JSON.stringify(value);
            } catch (error) {
                console.error('Failed to stringify cell value:', error);
                return '';
            }
        }
        return String(value);
    }

    function removeInvisibles(text) {
        return text
            .replace(/\u00A0/g, ' ')
            .replace(/[\u200B-\u200D\uFEFF]/g, '')
            .trim();
    }

    function toCsvRow(values) {
        return values
            .map(value => {
                const clean = removeInvisibles(normaliseCellValue(value));
                return `"${clean.replace(/"/g, '""')}"`;
            })
            .join(',');
    }

    function delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function updateTable(data) {
        const headerRow = document.getElementById('headerRow');
        const resultsBody = document.getElementById('resultsBody');

        const incomingKeys = Object.keys(data || {});
        if (!incomingKeys.length) {
            return false;
        }

        if (headerRow.children.length === 0) {
            currentDataKeys = incomingKeys;
            refreshDisplayHeaders();
            currentDataKeys.forEach(key => headerRow.appendChild(createHeaderCell(key)));
        } else if (incomingKeys.join('|') !== currentDataKeys.join('|')) {
            const newKeys = incomingKeys.filter(key => !currentDataKeys.includes(key));
            if (newKeys.length) {
                newKeys.forEach(key => {
                    currentDataKeys.push(key);
                    headerRow.appendChild(createHeaderCell(key));
                    exportRows.forEach(rowValues => rowValues.push(''));
                });
                refreshDisplayHeaders();

                Array.from(resultsBody.children).forEach(row => {
                    newKeys.forEach(() => {
                        const td = document.createElement('td');
                        td.textContent = '';
                        row.appendChild(td);
                    });
                });
            }
        }

        const keysForRow = currentDataKeys.length ? currentDataKeys : incomingKeys;
        const rowValues = keysForRow.map(key => normaliseCellValue(data[key]));
        totalReceivedRows += 1;

        exportRows.push(rowValues);

        const row = document.createElement('tr');
        rowValues.forEach(value => {
            const td = document.createElement('td');
            td.textContent = value;
            row.appendChild(td);
        });
        resultsBody.appendChild(row);

        while (resultsBody.children.length > MAX_RENDERED_ROWS) {
            resultsBody.removeChild(resultsBody.firstElementChild);
        }

        updateResultsStatus();

        return true;
    }

    function getTabUrl(tab) {
        return tab?.pendingUrl || tab?.url || '';
    }

    function isPageTab(tab) {
        const url = getTabUrl(tab);
        return typeof tab?.id === 'number' && !!url && !/^(chrome|chrome-extension|edge|about|devtools):/i.test(url);
    }

    function isApolloTab(tab) {
        return APOLLO_TAB_PATTERN.test(getTabUrl(tab));
    }

    function isSeamlessTab(tab) {
        return SEAMLESS_TAB_PATTERN.test(getTabUrl(tab));
    }

    function isWizaTab(tab) {
        return WIZA_TAB_PATTERN.test(getTabUrl(tab));
    }

    function isSupportedSearchTab(tab) {
        return isApolloTab(tab) || isSeamlessTab(tab) || isWizaTab(tab);
    }

    function updateSiteControls(tab) {
        const seamless = isSeamlessTab(tab);
        const wiza = isWizaTab(tab);
        const autoExcludeUnavailable = Boolean(tab && (seamless || wiza));
        if (stopExcludeBtn) {
            stopExcludeBtn.disabled = seamless || wiza;
            stopExcludeBtn.title = wiza
                ? 'Exclude processing is not available on Wiza.'
                : seamless
                    ? 'Exclude processing is not available on Seamless.'
                    : '';
        }
        if (autoExcludeEnabledInput) {
            autoExcludeEnabledInput.disabled = autoExcludeUnavailable;
            autoExcludeEnabledInput.title = autoExcludeUnavailable
                ? 'Automatic company exclusion is only available on Apollo.'
                : '';
        }
        if (autoExcludeLimitInput) {
            autoExcludeLimitInput.disabled = autoExcludeUnavailable;
            autoExcludeLimitInput.title = autoExcludeUnavailable
                ? 'Automatic company exclusion is only available on Apollo.'
                : '';
        }
        if (maxPagesInput) {
            maxPagesInput.disabled = seamless || wiza;
            maxPagesInput.title = wiza
                ? 'Wiza scraping continues through Load More until no more rows are available.'
                : seamless
                    ? 'Seamless scraping continues until the Next button is unavailable.'
                    : '';
        }
        if (wizaLoadSizeInput) {
            wizaLoadSizeInput.disabled = !wiza;
            wizaLoadSizeInput.title = wiza
                ? 'Choose how many Wiza leads to load per batch.'
                : 'Only used when the target tab is Wiza.';
        }
        if (wizaCompanyListField) {
            wizaCompanyListField.hidden = !wiza;
        }
        if (wizaCompanyListInput) {
            wizaCompanyListInput.disabled = !wiza;
            wizaCompanyListInput.title = wiza
                ? 'Wiza accepts up to 1,000 companies per bulk search; the full list will be processed in batches.'
                : 'Only used when the target tab is Wiza.';
        }
        if (wizaMiscField) {
            wizaMiscField.hidden = !wiza;
        }
        if (miscTabButton) {
            miscTabButton.hidden = !wiza;
            if (!wiza && activeToolbarTab === 'misc') {
                setToolbarTab('main');
            }
        }
        if (wizaLocationInputStartButton) {
            wizaLocationInputStartButton.disabled = !wiza;
        }
        if (wizaLocationListInput) {
            wizaLocationListInput.disabled = !wiza;
            wizaLocationListInput.title = wiza
                ? 'Click Start Inputting Locations to enter these locations in Wiza.'
                : 'Only used when the target tab is Wiza.';
        }
    }

    function setTargetTab(tab) {
        scrapeTabId = typeof tab?.id === 'number' ? tab.id : null;
        if (!tab) {
            updateSiteControls(null);
            activeTabLabel.textContent = 'No page tab selected';
            return;
        }

        const url = getTabUrl(tab);
        updateSiteControls(tab);
        let label = tab.title?.trim() || url || `Tab ${tab.id}`;
        try {
            const hostname = new URL(url).hostname.replace(/^www\./, '');
            label = `${hostname}${tab.title ? ` - ${tab.title}` : ''}`;
        } catch (error) {
            // Use the existing fallback label when URL parsing fails.
        }
        activeTabLabel.textContent = label;
    }

    async function resolveScrapeTab() {
        if (Number.isInteger(scrapeTabId)) {
            try {
                const existingTab = await chrome.tabs.get(scrapeTabId);
                if (isPageTab(existingTab)) {
                    setTargetTab(existingTab);
                    return existingTab;
                }
            } catch (error) {
                scrapeTabId = null;
            }
        }

        const tabs = await chrome.tabs.query({});
        const pageTabs = tabs.filter(isPageTab);
        const chosenTab = pageTabs.find(tab => tab.active && isSupportedSearchTab(tab))
            || pageTabs.find(isSupportedSearchTab)
            || pageTabs.find(tab => tab.active)
            || pageTabs[0]
            || null;

        setTargetTab(chosenTab);
        return chosenTab;
    }

    async function injectContentScript(tabId) {
        try {
            const existing = await chrome.tabs.sendMessage(tabId, { action: 'ping' });
            if (existing?.ok) {
                return;
            }
        } catch (error) {
            try {
                await chrome.scripting.executeScript({
                    target: { tabId },
                    files: ['wiza-helpers.js', 'content.js']
                });
                await chrome.scripting.insertCSS({
                    target: { tabId },
                    files: ['styles.css']
                });
            } catch (injectionError) {
                console.log('Content script injection failed:', injectionError);
                throw injectionError;
            }
        }
    }

    async function applyScrapeZoom(tabId) {
        if (!Number.isInteger(tabId)) {
            return;
        }

        if (zoomedScrapeTabId === tabId) {
            return;
        }

        if (zoomedScrapeTabId !== null) {
            await restoreScrapeZoom();
        }

        try {
            originalScrapeZoom = await chrome.tabs.getZoom(tabId);
            zoomedScrapeTabId = tabId;
            await chrome.tabs.setZoom(tabId, SCRAPE_ZOOM_LEVEL);
            await delay(350);
            console.log(`Set Apollo tab zoom to ${Math.round(SCRAPE_ZOOM_LEVEL * 100)}% for scraping. Original zoom was ${Math.round(originalScrapeZoom * 100)}%.`);
        } catch (error) {
            zoomedScrapeTabId = null;
            originalScrapeZoom = null;
            console.warn('Unable to set Apollo tab zoom for scraping:', error);
        }
    }

    async function restoreScrapeZoom() {
        if (zoomedScrapeTabId === null || originalScrapeZoom === null) {
            return;
        }

        const tabId = zoomedScrapeTabId;
        const zoom = originalScrapeZoom;
        zoomedScrapeTabId = null;
        originalScrapeZoom = null;

        try {
            await chrome.tabs.setZoom(tabId, zoom);
            console.log(`Restored Apollo tab zoom to ${Math.round(zoom * 100)}%.`);
        } catch (error) {
            console.warn('Unable to restore Apollo tab zoom:', error);
        }
    }

    const REALTIME_SERVER_ROOT = 'http://127.0.0.1:5055';

    startBtn.addEventListener('click', async () => {
        const cidValue = cidInput.value.trim();
        if (!cidValue) {
            alert('Please enter a CID before starting.');
            return;
        }

        currentCid = cidValue;
        updateModeState();
        const isRealtime = currentMode === 'realtime';

        if (isRealtime) {
            try {
                const response = await fetch(`${REALTIME_SERVER_ROOT}/health`, {
                    method: 'GET',
                    cache: 'no-store'
                });
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
            } catch (error) {
                console.warn('Realtime server ping failed:', error);
                const proceed = confirm('Realtime server is not responding. Continue anyway? Rows will queue locally until it is available.');
                if (!proceed) {
                    return;
                }
            }
        }

        try {
            const tab = await resolveScrapeTab();
            if (!tab) {
                alert('Open an Apollo, Seamless contacts-search, or Wiza app tab, then try again.');
                return;
            }

            setTargetTab(tab);
            await applyScrapeZoom(tab.id);
            await injectContentScript(tab.id);
            if (isApolloTab(tab)) {
                const locationFilterResponse = await chrome.tabs.sendMessage(tab.id, {
                    action: 'checkLocationFilter'
                });

                if (locationFilterResponse?.ok && locationFilterResponse.hasLocationFilter === false) {
                    const proceedWithoutLocation = confirm('No Apollo location filter was detected. Are you sure you want to scrape without a location filter?');
                    if (!proceedWithoutLocation) {
                        await restoreScrapeZoom();
                        return;
                    }
                }
            }

            const startResponse = await chrome.tabs.sendMessage(tab.id, {
                action: 'startScraping',
                maxPages: maxPagesInput.value,
                wizaLoadSize: normalizeWizaLoadSize(wizaLoadSizeInput.value),
                mode: currentMode,
                cid: currentCid,
                autoExcludeEnabled: autoExcludeEnabledInput.checked,
                autoExcludeLimit: normalizeAutoExcludeLimit(autoExcludeLimitInput.value),
                wizaCompanyList: isWizaTab(tab) ? (wizaCompanyListInput?.value || '') : ''
            });
            if (startResponse?.ok === false) {
                await restoreScrapeZoom();
                if (startResponse.message) {
                    alert(startResponse.message);
                }
            }
        } catch (error) {
            await restoreScrapeZoom();
            console.error('Error:', error);
            alert('Error: Open Apollo, Seamless, or Wiza in a normal browser tab and keep that tab available while scraping.');
        }
    });

    stopBtn.addEventListener('click', async () => {
        try {
            const tab = await resolveScrapeTab();
            if (tab) {
                await chrome.tabs.sendMessage(tab.id, { action: 'stopScraping' });
            }
        } catch (error) {
            console.error('Error sending stop command:', error);
        } finally {
            cleanupTable();
        }
    });

    stopExcludeBtn?.addEventListener('click', async () => {
        try {
            const tab = await resolveScrapeTab();
            if (tab) {
                await chrome.tabs.sendMessage(tab.id, { action: 'stopAndExclude' });
            }
        } catch (error) {
            console.error('Error sending stop + exclude command:', error);
        } finally {
            cleanupTable();
        }
    });

    chrome.runtime.onMessage.addListener(message => {
        if (message.type === 'scrapedData') {
            updateTable(message.data);
        } else if (message.type === 'scrapedDataBatch') {
            const batch = Array.isArray(message.data) ? message.data : [];
            batch.forEach(item => updateTable(item));
        } else if (message.type === 'error') {
            alert(message.message);
        } else if (message.type === 'scrapeStopped') {
            restoreScrapeZoom().catch(error => {
                console.warn('Unable to restore zoom after scrape stopped:', error);
            });
        }
    });

    function isCellEmptyText(text) {
        return removeInvisibles(text || '') === '';
    }

    function isRowEmpty(row) {
        const cells = Array.from(row.getElementsByTagName('td'));
        if (cells.length === 0) {
            return true;
        }
        return cells.every(td => isCellEmptyText(td.textContent));
    }

    async function saveCSV() {
        const cidValue = cidInput.value.trim() || currentCid;
        if (!cidValue) {
            alert('Please enter a CID before saving.');
            return;
        }
        currentCid = cidValue;

        if (!currentDataKeys.length || exportRows.length === 0) {
            alert('No data to export!');
            return;
        }

        const table = document.getElementById('resultsTable');
        const rows = Array.from(table.getElementsByTagName('tr'));
        const csvContent = [];
        const headers = currentDisplayHeaders.length
            ? currentDisplayHeaders.map(header => removeInvisibles(header))
            : Array.from(rows[0].getElementsByClassName('column-name')).map(cell => removeInvisibles(cell.textContent));
        csvContent.push(toCsvRow(headers));

        const bufferedRows = exportRows.filter(row => row.some(cell => !isCellEmptyText(cell)));

        if (bufferedRows.length === 0) {
            alert('No data to export!');
            return;
        }

        bufferedRows.forEach(rowValues => {
            csvContent.push(toCsvRow(rowValues));
        });

        const csvString = csvContent.join('\n');
        const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const filterCodes = await getApolloFilterCodesForFilename();
        a.download = buildFileName(currentCid, filterCodes);
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    saveCSVBtn.addEventListener('click', saveCSV);
    clearTableBtn?.addEventListener('click', () => cleanupTable({ clearDom: true }));

    function cleanupTable(options = {}) {
        if (options.clearDom) {
            exportRows = [];
            totalReceivedRows = 0;
            currentDataKeys = [];
            currentDisplayHeaders = [];
            document.getElementById('headerRow').innerHTML = '';
            document.getElementById('resultsBody').innerHTML = '';
            updateResultsStatus();
        }
    }

    resolveScrapeTab().catch(error => {
        console.warn('Unable to resolve initial scrape tab:', error);
        setTargetTab(null);
    });

    window.addEventListener('beforeunload', () => {
        restoreScrapeZoom().catch(error => {
            console.warn('Unable to restore zoom before closing popup:', error);
        });
    });
});
