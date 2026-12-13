# Lead Scraper Extension

A lightweight Chrome Extension (Manifest V3) for automated B2B lead extraction, contact enrichment, and workflow automation across **Apollo.io**, **Seamless.ai**, and **Wiza**.

| Platform | Target URL |
| :--- | :--- |
| **Apollo.io** | `app.apollo.io` |
| **Seamless.ai** | `login.seamless.ai/search/contacts` |
| **Wiza** | `wiza.co/app` |

> **Note:** Intended for personal workflow automation. Please respect each platform's terms of service.

## Features

- **Multi-Platform Extraction:** Scrapes prospect and company records directly from Apollo.io, Seamless.ai, and Wiza into a unified extension UI.
- **Apollo Smart Scraping:**
  - Configurable maximum page limits (e.g., `3` pages for free accounts, up to `100` pages for paid accounts).
  - Automatic company exclusion after a configurable lead threshold (default: `150` leads) with automatic resumption.
- **Wiza Automation & Batch Processing:**
  - Configurable load sizes (`25`, `50`, `75`, or `100` rows per batch; persisted across sessions).
  - Continuous "Load More" pagination until all matching prospects are collected.
  - Bulk company list batching (up to `1,000` companies per batch) and bulk location filter automation with retry handling in the **Misc** tab.
  - Strict LinkedIn URL normalization to prevent mixing other social links into the LinkedIn column.
- **Data Table & Export:**
  - Real-time results preview with custom column renaming, column removal, CSV export, and dark/light theme support.
  - Persists column preferences and scraper settings via `chrome.storage`.

## Tech Stack

- **Platform:** Chrome Extensions API (Manifest V3 — Service Worker, Content Scripts, `chrome.storage`, `chrome.tabs`)
- **Frontend & Logic:** Vanilla JavaScript (ES Modules), HTML5, CSS3
- **Testing:** Node.js built-in `assert` & `vm` test scripts (`tests/`)

## Setup Instructions

### 1. Clone the Repository

```bash
git clone https://github.com/kunokun12/lead-scraper-extension.git
```

### 2. Load Unpacked in Chrome

1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the `lead-scraper-extension` folder.
4. Pin the extension to your toolbar and click its icon while on Apollo.io, Seamless.ai, or Wiza to open the scraper window.

### 3. Quick Usage

- **Apollo.io:** Ensure the company exclude filter is visible before clicking **Start Scraping**. Configure your search fields so all expected columns render consistently:

![Apollo Search Settings](Search%20Field.png)

- **Wiza:** Open `wiza.co/app`, optionally paste bulk locations in the **Misc** tab, pick your preferred **Wiza Load Size**, and click **Start Scraping**.
- **Export:** Rename or hide columns directly in the table view, then click **Save CSV** to export your leads.

### 4. Run Tests (Optional)

```bash
node tests/wiza-helpers.test.js
node tests/wiza-batch-flow.test.js
node tests/wiza-location-flow.test.js
node tests/wiza-popup-flow.test.js
node tests/wiza-dom-fixture.test.js
```
