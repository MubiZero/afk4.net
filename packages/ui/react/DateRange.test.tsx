import { describe, expect, it, mock } from 'bun:test';
import { fireEvent, render, screen } from '@testing-library/react';
import { DateRange } from './DateRange';

describe('DateRange', () => {
  it('показывает обе границы под своими подписями', () => {
    render(<DateRange value={{ from: '2026-06-01', to: '2026-06-07' }} onChange={() => {}} fromLabel="С" toLabel="По" />);

    expect(screen.getByLabelText('С')).toHaveValue('2026-06-01');
    expect(screen.getByLabelText('По')).toHaveValue('2026-06-07');
  });

  it('меняет только ту границу, которую правят', () => {
    const onChange = mock();
    render(<DateRange value={{ from: '2026-06-01', to: '2026-06-07' }} onChange={onChange} fromLabel="С" toLabel="По" />);

    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-06-10' } });

    expect(onChange).toHaveBeenCalledWith({ from: '2026-06-01', to: '2026-06-10' });
  });
});
