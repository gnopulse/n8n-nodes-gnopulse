const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { NodeHelpers } = require('n8n-workflow');

const { parseRollingWindow, parseTemplateParams } = require('../dist/lib/rule');
const { GnoPulseTrigger } = require('../dist/nodes/GnoPulseTrigger/GnoPulseTrigger.node');

describe('parseTemplateParams', () => {
  for (const [name, params, expected] of [
    ['converts integers typed as text', { count: '5', within_secs: '600' }, { count: 5, within_secs: 600 }],
    ['keeps integers', { absent_for_secs: 600 }, { absent_for_secs: 600 }],
    ['splits a list typed as text', { functions: 'Pause, Resume' }, { functions: ['Pause', 'Resume'] }],
    ['keeps a list', { functions: ['Pause'] }, { functions: ['Pause'] }],
    ['keeps large amounts as text', { min_amount: '900719925474099312345' }, { min_amount: '900719925474099312345' }],
  ]) {
    it(name, () => {
      assert.deepEqual(parseTemplateParams(JSON.stringify(params)), expected);
      assert.deepEqual(parseTemplateParams(params), expected);
    });
  }

  for (const params of [
    '{"count":"5.5"}',
    '{"count":0}',
    '{"within_secs":"ten"}',
    '{"absent_for_secs":86401}',
    '{"functions":""}',
    '{"functions":[1]}',
    '[]',
    'null',
    'not json',
    JSON.stringify({ address: 'a'.repeat(16_000) }),
  ]) {
    it(`rejects ${params.slice(0, 30)}`, () => {
      assert.throws(() => parseTemplateParams(params));
    });
  }
});

describe('parseRollingWindow', () => {
  it('is off when both fields are unset', () => {
    for (const unset of [undefined, 0, '', '0']) {
      assert.equal(parseRollingWindow('address_activity', unset, unset), undefined);
    }
  });

  for (const [count, minutes] of [[5, 0], [0, 10], [1.5, 10], [-1, 10], [1_000_001, 10], [5, 1441], ['five', 10]]) {
    it(`rejects ${count} matches within ${minutes} minutes`, () => {
      assert.throws(() => parseRollingWindow('address_activity', count, minutes));
    });
  }
});

describe('rolling window fields', () => {
  const { description } = new GnoPulseTrigger();
  const { options } = description.properties.find(property => property.name === 'options');
  const isShown = (name, template) =>
    NodeHelpers.displayParameter(
      {},
      options.find(option => option.name === name),
      { typeVersion: 1 },
      description,
      { template },
    );

  for (const name of ['windowCount', 'windowMinutes']) {
    it(`hides ${name} for templates with their own window`, () => {
      assert.equal(isShown(name, 'address_activity'), true);
      assert.equal(isShown(name, 'realm_failure_spike'), false);
      assert.equal(isShown(name, 'realm_event_stops'), false);
    });
  }
});
