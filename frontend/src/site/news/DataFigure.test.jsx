import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DataFigure from './DataFigure';
import { describe as describeFigure, formatValue, ticks, validFigure } from './figure-data';

// Synthetic figure data.
const FIGURE = {
  title: 'Workshop scores by team and round',
  description: 'Line-follower lap scores recorded by the judges.',
  source: { name: 'Club judging sheet', url: 'https://example.org/judging-sheet' },
  x: { label: 'Team', categories: ['Alpha', 'Beta', 'Gamma'] },
  z: { label: 'Round', categories: ['Heat', 'Final'] },
  value: { label: 'Score', unit: 'points' },
  values: [[62, 71, 55], [78, 80, 69]],
};

describe('verified data figure', () => {
  it('without WebGL shows the static view, every value in a table with units, and the source', () => {
    render(<DataFigure figure={FIGURE} />); // jsdom has no WebGL
    const figure = screen.getByRole('figure', { name: FIGURE.title });
    expect(within(figure).getByRole('img', { name: /3D bar chart of Score \(points\) by Team and Round\. Highest: Beta, Final, 80 points/ })).toBeInTheDocument();
    expect(within(figure).getByText(/this device does not offer WebGL/)).toBeInTheDocument();
    expect(within(figure).queryByRole('button', { name: '3D view' })).not.toBeInTheDocument();
    const table = within(figure).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Team', 'Heat', 'Final']);
    const beta = within(table).getByRole('rowheader', { name: 'Beta' }).closest('tr');
    expect(within(beta).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['71 points', '80 points']);
    expect(within(figure).getByRole('link', { name: /Club judging sheet/ })).toHaveAttribute('href', FIGURE.source.url);
    expect(within(figure).getByRole('list', { name: 'Round (colour key)' })).toHaveTextContent('HeatFinal');
  });

  it('draws nothing for a figure without a second dimension or with mismatched values', () => {
    const { container } = render(<DataFigure figure={{ ...FIGURE, z: { label: 'Round', categories: ['Only'] }, values: [[1, 2, 3]] }} />);
    expect(container).toBeEmptyDOMElement();
    expect(validFigure({ ...FIGURE, values: [[1, 2], [3, 4]] })).toBe(false);
    expect(validFigure({ ...FIGURE, values: [[1, 2, -3], [4, 5, 6]] })).toBe(false);
  });

  it('formats values with their unit and picks round ticks', () => {
    expect(formatValue(1234.5, 'ms')).toBe('1,234.5 ms');
    expect(formatValue(12, '%')).toBe('12%');
    expect(ticks(80)).toEqual([0, 20, 40, 60, 80]);
    expect(ticks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(describeFigure(FIGURE)).toMatch(/All values are in the table below\.$/);
  });
});
