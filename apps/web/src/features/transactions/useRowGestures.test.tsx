import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useRowGestures } from './useRowGestures';

function Row({ onSwipe, onLongPress }: { onSwipe?: () => void; onLongPress?: () => void }) {
  const { handlers } = useRowGestures({ onSwipe, onLongPress });
  return (
    <div data-testid="row" {...handlers}>
      row
    </div>
  );
}

/**
 * Dispatches raw pointer events straight to the DOM, outside `act`, so React gets no chance to
 * re-render between them: what happens on a slow phone (or CI runner) during a quick flick.
 */
function pointer(el: Element, type: string, x: number, y = 10) {
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
}

describe('useRowGestures', () => {
  it('fires the swipe even when the row has not re-rendered since the last move', () => {
    const onSwipe = vi.fn();
    const { getByTestId } = render(<Row onSwipe={onSwipe} />);
    const row = getByTestId('row');
    pointer(row, 'pointerdown', 300);
    for (let dx = 15; dx <= 150; dx += 15) pointer(row, 'pointermove', 300 - dx);
    pointer(row, 'pointerup', 150);
    expect(onSwipe).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['too short', 60],
    ['vertical', 0],
  ])('does not fire for a %s drag', (_, dx) => {
    const onSwipe = vi.fn();
    const { getByTestId } = render(<Row onSwipe={onSwipe} />);
    const row = getByTestId('row');
    pointer(row, 'pointerdown', 300);
    pointer(row, 'pointermove', 300 - dx, dx === 0 ? 120 : 10);
    pointer(row, 'pointerup', 300 - dx);
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it('long-press fires after 500 ms unless the pointer moves first', () => {
    vi.useFakeTimers();
    try {
      const onLongPress = vi.fn();
      const { getByTestId } = render(<Row onLongPress={onLongPress} onSwipe={() => {}} />);
      const row = getByTestId('row');
      pointer(row, 'pointerdown', 300);
      vi.advanceTimersByTime(499);
      expect(onLongPress).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onLongPress).toHaveBeenCalledTimes(1);
      pointer(row, 'pointerup', 300);

      pointer(row, 'pointerdown', 300);
      pointer(row, 'pointermove', 270);
      vi.advanceTimersByTime(600);
      expect(onLongPress).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
