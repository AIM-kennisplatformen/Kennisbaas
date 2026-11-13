import { describe, expect, it, vi } from 'vitest';
import { formatChangeTime, describeChange } from '../../src/utils/changePresentation';
import { getCollaboratorColor } from '../../src/utils/collaboratorColors';

const now = new Date('2026-11-12T12:00:00');
describe('retained change presentation', () => {
  it.each([
    ['2026-11-12T11:59:40', 'just now'],
    ['2026-11-12T11:55:00', '5 minutes ago'],
    ['2026-11-12T10:00:00', '2 hours ago'],
    ['2026-11-11T23:59:00', 'yesterday'],
    ['2026-11-10T12:00:00', 'Tuesday'],
    ['2026-11-06T12:00:00', 'Friday'],
  ])('humanizes %s as %s', (timestamp, expected) => {
    expect(formatChangeTime(timestamp, now)).toBe(expected);
  });
  it('uses an absolute local date at the one-week boundary', () => {
    const timestamp = '2026-11-05T12:00:00';
    expect(formatChangeTime(timestamp, now)).toBe(new Date(timestamp).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }));
  });
  it('quotes only complete historical labels, including regex punctuation and overlapping labels', () => {
    expect(describeChange({ summary: 'Moved A+B', targets: [{ label: 'A+B' }, { label: 'A' }] })).toBe('moved «\u202fA+B\u202f»');
    expect(describeChange({ summary: 'Created Jazz and connected content', targets: [{ label: 'Jazz' }] })).toBe('created «\u202fJazz\u202f» and connected content');
    expect(describeChange({ summary: 'Moved 2 concepts', targets: [{ label: 'Moved' }, { label: '2' }] })).toBe('moved 2 concepts');
  });
  it('maps immutable accounts to stable colors independently of randomness and module lifetime', async () => {
    const first = getCollaboratorColor('1f50f919-6ef8-4673-b20e-21b92e311271');
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    vi.resetModules();
    const reloaded = await import('../../src/utils/collaboratorColors');
    expect(reloaded.getCollaboratorColor('1f50f919-6ef8-4673-b20e-21b92e311271')).toBe(first);
    expect(reloaded.getCollaboratorColor('b737b10e-cb07-43ef-9a32-a644f1cb1272')).not.toBe(first);
    random.mockRestore();
  });
});
