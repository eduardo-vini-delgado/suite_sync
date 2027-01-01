import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/app/App';

describe('App', () => {
  it('monta os providers e a rota inicial', () => {
    render(<App />);

    expect(
      screen.getByRole('heading', { name: 'Suite Sync' }),
    ).toBeInTheDocument();
  });
});
