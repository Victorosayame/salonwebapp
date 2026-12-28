import { staffList, staffPage } from './staff.service';
import { validDuration } from './staff-profile.schema';
import { Types } from 'mongoose';

describe('staff assignments and cursor boundaries', () => {
  it.each([15, 30, 480])('accepts aligned duration %s (AC-02)', (duration) => {
    expect(validDuration(duration)).toBe(true);
  });

  it.each([0, -15, 16, 30.5, 495])(
    'rejects invalid duration %s (AC-02)',
    (duration) => {
      expect(validDuration(duration)).toBe(false);
    },
  );

  it('round trips the order and ObjectId tie breaker', () => {
    const first = { _id: new Types.ObjectId(), sortOrder: 2 };
    const next = { _id: new Types.ObjectId(), sortOrder: 3 };
    const page = staffList([first, next], 1, (row) => row);
    expect(page.items).toEqual([first]);
    expect(staffPage(page.nextCursor!)).toEqual({
      $or: [
        { sortOrder: { $gt: 2 } },
        { sortOrder: 2, _id: { $gt: first._id } },
      ],
    });
    expect(() => staffPage('malformed')).toThrow('Invalid cursor.');
  });
});
