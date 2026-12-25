import { describe, expect, it } from 'vitest';
import { DRILL_DOWN, parentOf, showsBack } from './navigation';

describe('navigation', () => {
  it.each([
    ['/', null, null, false],
    ['/transactions', null, null, false],
    ['/transactions', DRILL_DOWN, null, true],
    // A filter edit dropped the state, but this tab was drilled into.
    ['/transactions', null, '/transactions', true],
    ['/reports', null, '/transactions', false],
    ['/reports', undefined, null, false],
    ['/more', null, null, false],
    ['/more/accounts', null, null, true],
    ['/import', null, null, true],
    ['/inbox', null, null, true],
  ])('%s with state %j (drilled into %s) shows back: %s', (path, state, drillPath, expected) => {
    expect(showsBack(path, state, drillPath)).toBe(expected);
  });

  it.each([
    ['/more/accounts', '/more'],
    ['/more/backup', '/more'],
    ['/import', '/more'],
    ['/import/sms', '/more'],
    ['/inbox', '/'],
    ['/transactions', '/'],
  ])('back from %s without history goes to %s', (path, parent) => {
    expect(parentOf(path)).toBe(parent);
  });
});
