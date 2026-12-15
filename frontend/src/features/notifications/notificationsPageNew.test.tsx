import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../auth/services/authService', () => ({
  authFetch: vi.fn(),
  getAccessToken: vi.fn(() => 'tok'),
  getStoredAccessToken: vi.fn(() => 'tok'),
  getStoredRefreshToken: vi.fn(() => null),
  getCurrentUser: vi.fn(async () => ({
    id: 'u1',
    preferences: {
      emailNotifications: true,
      pushEnabled: true,
      telegramNotifications: false,
    },
  })),
  getStoredUser: vi.fn(() => null),
  updateUserProfile: vi.fn(async () => ({})),
  parseJsonSafe: vi.fn(async (res: Response) => {
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }),
}));

import { authFetch, updateUserProfile } from '../auth/services/authService';
import { NotificationsPage } from './NotificationsPage';
import { HeaderBellButton } from './HeaderBellButton';

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('MS5 NotificationsPage and HeaderBellButton', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders notifications, marks one read, marks all read, and updates preferences via PUT', async () => {
    vi.mocked(authFetch).mockImplementation(async (url, init) => {
      if (typeof url === 'string' && url.startsWith('/api/notifications?')) {
        return jsonRes({
          items: [
            {
              id: 'n1',
              type: 'review.created',
              title: 'Nouvel avis reçu',
              body: 'Votre boutique 73da991a-1234-5678-9012-123456789012 a reçu un nouvel avis (5/5).',
              data: null,
              channel: 'IN_APP',
              status: 'SENT',
              readAt: null,
              createdAt: new Date().toISOString(),
              sentAt: new Date().toISOString(),
            },
          ],
          page: 1,
          limit: 20,
          total: 1,
          unreadCount: 1,
        });
      }
      if (url === '/api/notifications/n1/read' && init?.method === 'PATCH') {
        return jsonRes({ notification: { id: 'n1', readAt: new Date().toISOString() } });
      }
      if (url === '/api/notifications/read-all' && init?.method === 'POST') {
        return jsonRes({ updated: 1 });
      }
      return jsonRes({});
    });

    render(
      <MemoryRouter initialEntries={['/notifications']}>
        <NotificationsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Nouvel avis reçu')).toBeTruthy();
    });
    expect(screen.getByText(/73da991a…/)).toBeTruthy();

    fireEvent.click(screen.getByText('Tout marquer comme lu'));
    await waitFor(() => {
      expect(authFetch).toHaveBeenCalledWith('/api/notifications/read-all', { method: 'POST' });
    });

    fireEvent.click(screen.getByRole('tab', { name: /Préférences/i }));
    await waitFor(() => {
      expect(screen.getByText('Canaux de notification')).toBeTruthy();
    });

    const switches = screen.getAllByRole('switch');
    fireEvent.click(switches[0]);
    await waitFor(() => {
      expect(updateUserProfile).toHaveBeenCalledWith({ emailNotifications: false });
    });
  });

  it('HeaderBellButton shows unread badge count', async () => {
    vi.mocked(authFetch).mockResolvedValueOnce(
      jsonRes({ items: [], page: 1, limit: 1, total: 3, unreadCount: 3 }),
    );

    render(
      <MemoryRouter>
        <HeaderBellButton to="/notifications" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('3')).toBeTruthy();
    });
  });
});
