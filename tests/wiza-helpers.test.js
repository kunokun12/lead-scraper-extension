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
assert.equal(helpers.COMPANY_BATCH_SIZE, 1000);
assert.deepEqual(Array.from(helpers.normalizeCompanyList('  acme.com\n\n Example Inc. \r\n')), [
  'acme.com',
  'Example Inc.'
]);
assert.deepEqual(Array.from(helpers.splitCompanyList('one\ntwo\nthree', 2)).map(batch => Array.from(batch)), [
  ['one', 'two'],
  ['three']
]);
const exactlyOneThousand = Array.from({ length: 1000 }, (_, index) => `company-${index + 1}`).join('\n');
assert.equal(helpers.splitCompanyList(exactlyOneThousand).length, 1);
const oneThousandAndOne = `${exactlyOneThousand}\ncompany-1001`;
assert.deepEqual(Array.from(helpers.splitCompanyList(oneThousandAndOne), batch => batch.length), [1000, 1]);
assert.deepEqual(Array.from(helpers.splitCompanyList([' first ', '', 'second '], 2)).map(batch => Array.from(batch)), [['first', 'second']]);
assert.equal(helpers.getWizaCompanySelectionAction('', false), 'already-clear');
assert.equal(helpers.getWizaCompanySelectionAction(null, false), 'already-clear');
assert.equal(helpers.getWizaCompanySelectionAction('Acme', true), 'clear');
assert.equal(helpers.getWizaCompanySelectionAction('Acme', false), 'wait-for-clear');
assert.deepEqual(Array.from(helpers.splitLocationList(' United States, Canada\nUnited States\r\n  Germany ')), [
  'United States',
  'Canada',
  'Germany'
]);
assert.deepEqual(Array.from(helpers.splitLocationList(['Japan', '', ' japan ', 'Australia'])), [
  'Japan',
  'Australia'
]);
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
