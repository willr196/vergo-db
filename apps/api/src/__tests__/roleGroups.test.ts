import test from 'node:test';
import assert from 'node:assert/strict';
import { groupRoleCounts, roleGroupLabel, roleNamesForLabel } from '../services/roleGroups';

const stored = [
  'Bar staff', 'Bartender', 'Bartenders', 'Waiting staff', 'Waiter', 'Kitchen porters',
  'Kitchen Porter', 'Runners', 'Hosts and front of house', 'Front of House', 'Chefs and cooks',
  'Chef', 'Magician'
];

test('old and new wording land in the apply form group', () => {
  assert.equal(roleGroupLabel('Bartender'), 'Bar staff');
  assert.equal(roleGroupLabel('waiter'), 'Waiting staff');
  assert.equal(roleGroupLabel('Front of House'), 'Hosts and front of house');
  assert.equal(roleGroupLabel('Chef'), 'Chefs and cooks');
  assert.equal(roleGroupLabel('Kitchen Porter'), 'Kitchen porters');
  assert.equal(roleGroupLabel('Magician'), 'Magician');
  // The roles added to the form in Dec 2026, and the old words for them.
  assert.equal(roleGroupLabel('Barista'), 'Baristas');
  assert.equal(roleGroupLabel('Mixologist'), 'Cocktail specialists');
  assert.equal(roleGroupLabel('Scare actor'), 'Themed staff and scare actors');
  assert.equal(roleGroupLabel('Event manager'), 'Event managers');
  // Event supervisors (Dec 2026): the singular and a bare Supervisor too; a door supervisor stays Security.
  assert.equal(roleGroupLabel('Supervisor'), 'Event supervisors');
  assert.equal(roleGroupLabel('Event supervisor'), 'Event supervisors');
  assert.equal(roleGroupLabel('event  Supervisors'), 'Event supervisors');
  assert.equal(roleGroupLabel('Door supervisor'), 'Security');
  assert.equal(roleGroupLabel('Set-up crew'), 'Set-up and pack-down crew');
});

test('a filter label matches every stored name in its group', () => {
  assert.deepEqual(roleNamesForLabel('Bar staff', stored), ['Bar staff', 'Bartender', 'Bartenders']);
  assert.deepEqual(roleNamesForLabel('Waiting staff', stored), ['Waiting staff', 'Waiter']);
  // An old label still works, for a bookmarked or half-loaded filter.
  assert.deepEqual(roleNamesForLabel('Chef', stored), ['Chefs and cooks', 'Chef']);
  assert.deepEqual(roleNamesForLabel('Magician', stored), ['Magician']);
});

test('options merge counts, apply form order first, empty roles dropped', () => {
  const options = groupRoleCounts([
    { name: 'Magician', count: 1 },
    { name: 'Bartender', count: 3 },
    { name: 'Bar staff', count: 2 },
    { name: 'Waiting staff', count: 4 },
    { name: 'Runner', count: 0 }
  ]);
  assert.deepEqual(options, [
    { label: 'Waiting staff', count: 4 },
    { label: 'Bar staff', count: 5 },
    { label: 'Magician', count: 1 }
  ]);
});

test('Event supervisors: on the apply form just before Event managers, filtered with the singular and a bare Supervisor, not a door supervisor', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { STAFF_ROLE_NAMES } = require('../config/staffRoles');
  const names = [...STAFF_ROLE_NAMES];
  assert.equal(names.indexOf('Event supervisors'), names.indexOf('Event managers') - 1);
  const held = ['Event supervisors', 'Event supervisor', 'Supervisor', 'Door supervisor', 'Event managers'];
  assert.deepEqual(roleNamesForLabel('Event supervisors', held), ['Event supervisors', 'Event supervisor', 'Supervisor']);
  assert.deepEqual(groupRoleCounts([{ name: 'Event supervisor', count: 2 }, { name: 'Event supervisors', count: 1 }, { name: 'Event managers', count: 1 }]),
    [{ label: 'Event supervisors', count: 3 }, { label: 'Event managers', count: 1 }]);
});

test('every role on the apply form is its own group label', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { STAFF_ROLE_NAMES } = require('../config/staffRoles');
  for (const name of STAFF_ROLE_NAMES) assert.equal(roleGroupLabel(name), name);
});
