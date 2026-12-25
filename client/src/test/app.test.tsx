import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../components/ui/Button';
import { LandingPage } from '../pages/LandingPage';

describe('Button component', () => {
  it('renders label and disables button when loading', async () => {
    render(<Button isLoading>Save changes</Button>);
    const btn = screen.getByRole('button', { name: /save changes/i });
    expect(btn).toBeDisabled();
  });

  it('calls onClick handler when enabled', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Click me</Button>);
    await user.click(screen.getByRole('button', { name: 'Click me' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('LandingPage', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, error: { code: 'OFFLINE', message: 'offline' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    );
  });

  it('renders hero headline, tagline, primary CTAs, and toggles pricing cycle', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    );

    expect(
      screen.getByRole('heading', { name: /Your team's work\. Finally in sync\./i })
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Keep your team aligned\. Keep your work moving\./i).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /Start for Free/i }).length).toBeGreaterThan(0);

    // Default annual pricing shows $9 for Pro
    await waitFor(() => {
      expect(screen.getByText('$9')).toBeInTheDocument();
    });

    // Switch to monthly pricing -> $12 for Pro
    await user.click(screen.getByRole('button', { name: 'Monthly' }));
    expect(screen.getByText('$12')).toBeInTheDocument();
  });
});
