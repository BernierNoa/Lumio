import { describe, expect, it } from 'vitest';
import { CORE_NAME } from '../src/index';

describe('@lumio/core', () => {
  it('expose son nom', () => {
    expect(CORE_NAME).toBe('@lumio/core');
  });
});
