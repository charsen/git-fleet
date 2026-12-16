import { describe, expect, it } from 'vitest';
import { splitUpstreamName, upstreamBranchDiffers } from './upstream-name.js';

describe('upstream short name', () => {
  it('splits the remote name at the first slash so branch names with slashes stay whole', () => {
    expect(splitUpstreamName('origin/master')).toEqual({ remote: 'origin', branch: 'master' });
    expect(splitUpstreamName('origin/feature/cloud-nightly')).toEqual({ remote: 'origin', branch: 'feature/cloud-nightly' });
    expect(splitUpstreamName(null)).toBeNull();
    expect(splitUpstreamName('origin/')).toBeNull();
    expect(splitUpstreamName('origin')).toBeNull();
  });

  it('flags only differently named upstream branches as a mismatch', () => {
    expect(upstreamBranchDiffers('Test', 'origin/master')).toBe(true);
    expect(upstreamBranchDiffers('master', 'origin/master')).toBe(false);
    expect(upstreamBranchDiffers('feature/x', 'origin/feature/x')).toBe(false);
    expect(upstreamBranchDiffers('Test', null)).toBe(false);
    expect(upstreamBranchDiffers(null, 'origin/master')).toBe(false);
  });
});
