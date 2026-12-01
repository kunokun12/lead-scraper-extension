# Apollo Scraper Extension

A simple Chrome extension for scraping data from Apollo, Seamless, and Wiza. This is for personal use only.

## Installation

### Option 1: Using Git
```bash
git clone https://github.com/kunokun12/apollo-scraper.git
```

### Option 2: Manual Download
1. Download the extension files to your computer

### Loading the Extension
1. Open Chrome and go to `chrome://extensions/`
2. Enable "Developer mode" (toggle in the top-right corner)
3. Click "Load unpacked" and select the extension directory
4. The extension should now appear in your Chrome toolbar

## Usage

### Before Starting
- Make sure the company exclude filter is visible in Apollo before clicking "Start Scraping"
- Required: Set your Apollo search settings as shown below before scraping. This ensures all required columns load consistently and the scraper captures complete data.
- For Wiza, open `wiza.co/app` or a Wiza prospect page. Choose **Load 25 More**, **Load 50 More**, **Load 75 More**, or **Load 100 More**; 100 is the default. Wiza scraping continues through its Load More control until no more rows are available.

![Apollo Search Settings](Search%20Field.png)

### Settings
- **Free/Non-working account**: Set maximum pages to 3
- **Paid/Working account**: You can set up to 100 pages
- **Automatic company exclusion**: Enabled by default. Apollo scraping automatically excludes a company after the configured number of leads (150 by default), then resumes with the next results.
- **Wiza load size**: The selected Wiza batch size is remembered by the extension. Wiza lead LinkedIn URLs are kept in the LinkedIn URL column; X/Twitter and other social links are not substituted there.

### Customization
- You can rename and remove columns in the table
- Your column preferences will be remembered by the extension

## Notes
- This extension is for personal use only
- Make sure to follow Apollo's terms of service when using this tool
