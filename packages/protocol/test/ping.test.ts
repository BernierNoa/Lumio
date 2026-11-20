import { describe, expect, it } from 'vitest';
import { PingSchema } from '../src/index';

describe('@lumio/protocol', () => {
  it('valide un ping et rejette le reste', () => {
    expect(PingSchema.parse({ type: 'ping', ts: 1 })).toEqual({ type: 'ping', ts: 1 });
    expect(PingSchema.safeParse({ type: 'pong' }).success).toBe(false);
  });
});
