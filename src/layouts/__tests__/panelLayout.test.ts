import { expect, it } from 'vitest';
import { panelLayout } from '../panelLayout';

it('preserves the editor width when the sidebar and details panel compete for space', () => {
  for (const details of [true, false]) {
    for (let width = 320; width <= 2560; width += 5) {
      const { chatSpace, dockedDetails } = panelLayout(width, false, details);
      for (const desired of [440, 680]) {
        const dockedChat = chatSpace >= desired ? desired : 0;
        expect(width - dockedDetails - dockedChat).toBeGreaterThanOrEqual(Math.min(width, 360));
      }
    }
  }
});

it('docks panels only when there is room and always overlays on mobile', () => {
  expect(panelLayout(800, false, false).chatSpace).toBe(440);
  expect(panelLayout(799, false, false).chatSpace).toBe(439);
  expect(panelLayout(610, false, true).dockedDetails).toBe(250);
  expect(panelLayout(609, false, true).dockedDetails).toBe(0);
  expect(panelLayout(720, true, true)).toEqual({ chatSpace: 0, dockedDetails: 0 });
  expect(panelLayout(1500, false, true).chatSpace).toBeGreaterThanOrEqual(680);
});
