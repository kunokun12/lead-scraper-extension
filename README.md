# Lead Scraper Extension

A lightweight Chrome extension for scraping lead and company data from **Apollo.io**, **Seamless.ai**, and **Wiza** directly from your browser.

| Platform | Website |
| :---: | :--- |
| <img src="https://www.google.com/s2/favicons?domain=apollo.io&sz=64" width="28" height="28" alt="Apollo.io" /> | **Apollo.io** (`app.apollo.io`) |
| <img src="https://www.google.com/s2/favicons?domain=seamless.ai&sz=64" width="28" height="28" alt="Seamless.ai" /> | **Seamless.ai** (`login.seamless.ai`) |
| <img src="https://www.google.com/s2/favicons?domain=wiza.co&sz=64" width="28" height="28" alt="Wiza" /> | **Wiza** (`wiza.co/app`) |

> **Note:** This extension is intended for personal use only. Please respect each platform's terms of service when using this tool.

---

## Features

- **Multi-Platform Support:** Scrape prospect and company data from **Apollo**, **Seamless**, and **Wiza**.
- **Apollo Smart Scraping:**
  - Configurable maximum page limits (e.g., 3 pages for free/non-working accounts, up to 100 pages for paid/working accounts).
  - **Automatic Company Exclusion:** Enabled by default—automatically excludes a company after a configured number of leads (150 by default) and resumes with the next results.
- **Wiza Automation & Scraping:**
  - **Configurable Load Size:** Choose between **Load 25 More**, **Load 50 More**, **Load 75 More**, or **Load 100 More** (100 is the default; your selection is remembered).
  - **Continuous Loading:** Automatically advances through Wiza's Load More control until no more rows are available.
  - **Clean LinkedIn URLs:** Keeps Wiza lead LinkedIn URLs strictly in the LinkedIn URL column without substituting X/Twitter or other social links.
  - **Wiza Location Filter Automation (Misc Tab):** Paste a list of locations (one per line or comma-separated) in the **Misc** tab to automatically search and select them in Wiza's Location filter with built-in retry handling.
- **Table Customization:** Rename and remove columns in the results table—your column preferences are saved automatically.

---

## Installation

### 1. Get the Extension Files
Clone the repository using Git:
```bash
git clone https://github.com/kunokun12/lead-scraper-extension.git
```
*(Or download the repository ZIP and extract it to a folder on your computer.)*

### 2. Load into Chrome
1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** using the toggle in the top-right corner.
3. Click **Load unpacked** and select the `lead-scraper-extension` directory.
4. Pin or open the extension from your Chrome toolbar.

---

## Usage

### Apollo Setup
- Make sure the **company exclude filter** is visible in Apollo before clicking **Start Scraping**.
- Configure your Apollo search settings as shown below so all required columns load consistently:

![Apollo Search Settings](Search%20Field.png)

| Account Type | Recommended Max Pages |
| :--- | :--- |
| Free / Non-working account | `3` |
| Paid / Working account | Up to `100` |

### Wiza Setup
1. Open `wiza.co/app` or a Wiza prospect page.
2. *(Optional)* Use the **Misc** tab in the extension popup to bulk-input **Wiza Locations** (separated by new lines or commas) before scraping.
3. Select your preferred **Wiza Load Size** (`25`, `50`, `75`, or `100` — default `100`).
4. Click **Start Scraping** to collect rows until all available results are loaded.

### Customizing Output
- Rename or remove columns directly in the extension's table view.
- All column preferences and Wiza load size selections persist across sessions.
