import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { AppProviders, AppRoutes } from './App';
import { setConsent } from './lib/consent';
import { captureUtm, parseUtm, utmForSignup } from './lib/utm';
import type { AuthTokens, Role } from './types/api';

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function session(role: Role): AuthTokens {
  return {
    accessToken: 'access',
    refreshToken: 'refresh-next',
    tokenType: 'Bearer',
    expiresIn: '15m',
    user: { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com', role, createdAt: '2026-11-01T00:00:00Z', updatedAt: '' },
  };
}

function mockBackend(role: Role | null) {
  if (role) localStorage.setItem('support.refreshToken', 'refresh-stored');
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/auth/refresh')) return role ? json(200, session(role)) : json(401, {});
    if (url.endsWith('/auth/register') && init?.method === 'POST') return json(201, { user: session('CUSTOMER').user });
    return json(404, { code: 'NOT_FOUND', message: 'Not found' });
  });
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    </MemoryRouter>,
  );
}

describe('cookie banner', () => {
  it('asks once, with two equally weighted choices, and remembers the answer', async () => {
    mockBackend(null);
    const { unmount } = renderAt('/privacy');

    const banner = screen.getByRole('region', { name: 'Cookie preferences' });
    const essential = within(banner).getByRole('button', { name: 'Essential only' });
    const optional = within(banner).getByRole('button', { name: 'Allow optional' });
    expect(essential.className).toBe(optional.className);

    await userEvent.click(essential);
    expect(screen.queryByRole('region', { name: 'Cookie preferences' })).not.toBeInTheDocument();
    expect(localStorage.getItem('support.consent')).toBe('essential');

    unmount();
    renderAt('/privacy');
    expect(screen.queryByRole('region', { name: 'Cookie preferences' })).not.toBeInTheDocument();
  });

  it('can be reopened from "Cookie settings" in the footer', async () => {
    mockBackend(null);
    setConsent('all');
    renderAt('/terms');

    await userEvent.click(screen.getByRole('button', { name: 'Cookie settings' }));
    const banner = screen.getByRole('region', { name: 'Cookie preferences' });
    expect(banner).toHaveTextContent('Current choice: essential and optional');
  });
});

describe('UTM tracking', () => {
  it('reads only utm_ parameters, trimmed and length-limited', () => {
    expect(parseUtm(`?utm_source=newsletter&utm_campaign=${'x'.repeat(150)}&email=a@b.c`)).toEqual({
      source: 'newsletter',
      campaign: 'x'.repeat(100),
    });
    expect(parseUtm('?ref=abc')).toBeNull();
  });

  it('keeps the campaign only after optional cookies are allowed', () => {
    const stop = captureUtm('?utm_source=facebook&utm_medium=social');
    expect(utmForSignup()).toBeUndefined();
    expect(localStorage.getItem('support.utm')).toBeNull();

    setConsent('all');
    expect(utmForSignup()).toEqual({ source: 'facebook', medium: 'social' });
    stop();
  });

  it('discards the campaign when the visitor chooses essential only', () => {
    const stop = captureUtm('?utm_source=facebook');
    setConsent('essential');

    expect(sessionStorage.getItem('support.utm.pending')).toBeNull();
    expect(localStorage.getItem('support.utm')).toBeNull();
    expect(utmForSignup()).toBeUndefined();
    stop();
  });
});

describe('registration consent', () => {
  async function fill() {
    await userEvent.type(screen.getByLabelText('Full name'), 'Grace Hopper');
    await userEvent.type(screen.getByLabelText('Email'), 'grace@example.com');
    await userEvent.type(screen.getByLabelText(/^Password/), 'CorrectHorse123');
  }

  it('starts with both boxes unticked and blocks sign-up until both are ticked', async () => {
    const fetchMock = mockBackend(null);
    renderAt('/register');
    await fill();

    expect(screen.getByRole('checkbox', { name: /Terms of Service/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /at least 16/ })).not.toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByText(/accept the Terms and Privacy Policy/)).toBeInTheDocument();
    expect(screen.getByText(/must be at least 16/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/auth/register'))).toBe(false);
  });

  it('sends the consent with the registration', async () => {
    const fetchMock = mockBackend(null);
    renderAt('/register');
    await fill();
    await userEvent.click(screen.getByRole('checkbox', { name: /Terms of Service/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /at least 16/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/auth/register'))).toBe(true),
    );
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/auth/register'))!;
    expect(JSON.parse(String(call[1]?.body))).toMatchObject({ acceptTerms: true, ageConfirmed: true });
    expect(JSON.parse(String(call[1]?.body))).not.toHaveProperty('utm');
  });
});

describe('public pages', () => {
  it.each([
    ['/refunds', 'Refund Policy'],
    ['/cookies', 'Cookie Policy'],
    ['/contact', 'Contact us'],
  ])('renders %s for signed-out visitors', (path, heading) => {
    mockBackend(null);
    renderAt(path);
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });

  it('states that the service is free with no hidden fees', () => {
    mockBackend(null);
    renderAt('/refunds');
    expect(screen.getByText(/no subscriptions, trials that turn into paid plans, or hidden fees/)).toBeInTheDocument();
  });

  it('starts every public page with a skip link to the main content', () => {
    mockBackend(null);
    const { container } = renderAt('/');
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveAttribute('href', '#main');
    expect(container.querySelector('main#main')).not.toBeNull();
  });

  it('has a mobile menu with the section links and Contact', async () => {
    mockBackend(null);
    renderAt('/');
    await userEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const menu = screen.getByRole('navigation', { name: 'Menu' });
    expect(within(menu).getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact');
    expect(within(menu).getByRole('link', { name: 'FAQ' })).toBeInTheDocument();
  });

  it('filters the FAQ by search words', async () => {
    mockBackend(null);
    renderAt('/contact');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search the FAQ' }), 'telegram');
    expect(screen.getByRole('button', { name: /use it on Telegram/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /file types/ })).not.toBeInTheDocument();
  });

  it('shows the latest evaluation result, not the best one', () => {
    mockBackend(null);
    renderAt('/');
    expect(screen.getByText(/latest run \(17 November 2026\)/)).toBeInTheDocument();
  });
});

describe('order claim links', () => {
  it('keeps the claim link through sign-in', async () => {
    mockBackend(null);
    renderAt('/claim-order?token=abc123');

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    // "Create an account" carries the link on, so new customers come back to it too.
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/register');
  });

  it('adds the order for a signed-in customer and confirms it', async () => {
    const fetchMock = mockBackend('CUSTOMER');
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return json(200, session('CUSTOMER'));
      if (url.endsWith('/orders/claim') && init?.method === 'POST') {
        expect(JSON.parse(String(init.body))).toEqual({ token: 'abc123' });
        return json(200, { orderNumber: 'ORD-90001' });
      }
      return json(404, { code: 'NOT_FOUND', message: 'Not found' });
    });
    renderAt('/claim-order?token=abc123');

    expect(await screen.findByRole('heading', { name: 'Order ORD-90001 is now on your account' })).toBeInTheDocument();
  });

  it('explains a used or invalid link', async () => {
    const fetchMock = mockBackend('CUSTOMER');
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return json(200, session('CUSTOMER'));
      if (url.endsWith('/orders/claim')) {
        return json(404, { code: 'CLAIM_LINK_INVALID', message: 'This link is not valid or has already been used.' });
      }
      return json(404, { code: 'NOT_FOUND', message: 'Not found' });
    });
    renderAt('/claim-order?token=used');

    expect(await screen.findByText('This link is not valid or has already been used.')).toBeInTheDocument();
  });
});

describe('integrations page', () => {
  it('shows a new API key once, and only to administrators', async () => {
    const fetchMock = mockBackend('ADMIN');
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return json(200, session('ADMIN'));
      if (url.endsWith('/admin/api-keys') && init?.method === 'POST') {
        return json(201, {
          apiKey: { id: 'k1', name: 'Shop', prefix: 'sdk_ABCDEFGH', key: 'sdk_ABCDEFGHsecret', createdAt: '', lastUsedAt: null, revokedAt: null },
        });
      }
      if (url.endsWith('/admin/api-keys')) return json(200, { keys: [] });
      return json(404, { code: 'NOT_FOUND', message: 'Not found' });
    });
    renderAt('/integrations');

    await userEvent.type(await screen.findByLabelText('Key name'), 'Shop');
    await userEvent.click(screen.getByRole('button', { name: /Create key/ }));

    expect(await screen.findByText('sdk_ABCDEFGHsecret')).toBeInTheDocument();
    expect(screen.getByText(/It will not be shown again/)).toBeInTheDocument();
  });

  it('uploads a CSV and lists the problem rows when it is rejected', async () => {
    const fetchMock = mockBackend('ADMIN');
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) return json(200, session('ADMIN'));
      if (url.endsWith('/admin/orders/import') && init?.method === 'POST') {
        expect(init.body).toBeInstanceOf(FormData);
        return json(400, {
          code: 'CSV_INVALID',
          message: 'The file has 1 problem(s). Nothing was imported.',
          details: [{ row: 3, message: 'customerEmail: customerEmail must be an email' }],
        });
      }
      if (url.endsWith('/admin/api-keys')) return json(200, { keys: [] });
      return json(404, { code: 'NOT_FOUND', message: 'Not found' });
    });
    renderAt('/integrations');

    const file = new File(['order_number\n'], 'orders.csv', { type: 'text/csv' });
    await userEvent.upload(await screen.findByLabelText(/CSV file/), file);
    await userEvent.click(screen.getByRole('button', { name: /Upload orders/ }));

    expect(await screen.findByText(/Nothing was imported/)).toBeInTheDocument();
    expect(screen.getByText('Row 3: customerEmail: customerEmail must be an email')).toBeInTheDocument();
  });

  it('is not available to customers', async () => {
    mockBackend('CUSTOMER');
    renderAt('/integrations');
    expect(await screen.findByRole('heading', { name: /AI Assistant/ })).toBeInTheDocument();
  });
});

describe('forms and search', () => {
  it('lets the user show and hide the password when signing in', async () => {
    mockBackend(null);
    renderAt('/login');
    const input = screen.getByLabelText('Password');
    expect(input).toHaveAttribute('type', 'password');

    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
  });

  it('opens site search with Ctrl+K and goes to the chosen result', async () => {
    mockBackend('CUSTOMER');
    renderAt('/settings');
    await screen.findByRole('heading', { name: 'Settings' });

    await userEvent.keyboard('{Control>}k{/Control}');
    const dialog = screen.getByRole('dialog', { name: 'Search the site' });
    await userEvent.type(within(dialog).getByRole('combobox'), 'refund policy');
    expect(within(dialog).getAllByRole('option')[0]).toHaveTextContent('Refund Policy');

    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: 'Refund Policy' })).toBeInTheDocument();
  });

  it('only offers pages the role may open', async () => {
    mockBackend('CUSTOMER');
    renderAt('/settings');
    await screen.findByRole('heading', { name: 'Settings' });

    await userEvent.click(screen.getByRole('button', { name: 'Search the site' }));
    const dialog = screen.getByRole('dialog', { name: 'Search the site' });
    await userEvent.type(within(dialog).getByRole('combobox'), 'users');
    expect(within(dialog).queryByRole('option', { name: /Accounts and roles/ })).not.toBeInTheDocument();
  });

  it('asks for the email before deleting the account', async () => {
    mockBackend('CUSTOMER');
    renderAt('/settings?tab=security');

    await userEvent.click(await screen.findByRole('button', { name: /Delete my account/ }));
    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete account' });
    expect(confirm).toBeDisabled();

    await userEvent.type(within(dialog).getByLabelText('Email address'), 'ada@example.com');
    expect(confirm).toBeEnabled();
  });
});
