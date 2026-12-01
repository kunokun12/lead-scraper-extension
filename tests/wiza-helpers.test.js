const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const helperSource = fs.readFileSync(path.join(__dirname, '..', 'wiza-helpers.js'), 'utf8');
const context = { URL, console, Set, String, Number, Object, Array, globalThis: {} };
context.globalThis = context;
vm.runInNewContext(helperSource, context, { filename: 'wiza-helpers.js' });
const helpers = context.WizaScraperHelpers;

assert.deepEqual(Array.from(helpers.LOAD_SIZES), [25, 50, 75, 100]);
for (const size of helpers.LOAD_SIZES) {
  assert.equal(helpers.normalizeLoadSize(size), size);
  assert.equal(helpers.getLoadButtonLabel(size), `Load ${size} More`);
}
assert.equal(helpers.normalizeLoadSize('75'), 75);
assert.equal(helpers.normalizeLoadSize('999'), 100);
assert.equal(helpers.normalizeLoadSize('not-a-size'), 100);
assert.equal(helpers.parseLoadButtonCount('Load 78 More'), 78);
assert.equal(helpers.parseLoadButtonCount('Load 100 More'), 100);
assert.equal(helpers.parseLoadButtonCount('Load More'), null);
assert.equal(helpers.isLoadButtonLabel('Load 78 More'), true);
assert.equal(helpers.isLoadButtonLabel('Load 0 More'), false);

assert.equal(helpers.isWizaUrl('https://wiza.co/app'), true);
assert.equal(helpers.isWizaUrl('https://wiza.co/app/prospect?q=abc'), true);
assert.equal(helpers.isWizaUrl('https://www.wiza.co/app/prospect'), true);
assert.equal(helpers.isWizaUrl('https://wiza.co/login'), false);
assert.equal(helpers.isWizaUrl('https://app.apollo.io/#/people'), false);

const classified = helpers.classifyUrls([
  'https://x.com/hartmanncentral',
  'https://linkedin.com/in/hartmanncentral?trk=profile',
  'https://www.facebook.com/hartmanncentral',
  'https://6sense.com/',
  'https://linkedin.com/company/6sense'
]);
assert.deepEqual(Array.from(classified.linkedinPeople), ['https://linkedin.com/in/hartmanncentral']);
assert.deepEqual(Array.from(classified.linkedinCompany), ['https://linkedin.com/company/6sense']);
assert.deepEqual(Array.from(classified.websites), ['https://6sense.com']);
assert.deepEqual(Array.from(classified.social), [
  'https://x.com/hartmanncentral',
  'https://www.facebook.com/hartmanncentral'
]);
assert.equal(classified.linkedinPeople.some(url => /x\.com|facebook\.com/i.test(url)), false);

console.log('PASS wiza-helpers.test.js: load-size validation, Wiza URL detection, and LinkedIn-only classification');
