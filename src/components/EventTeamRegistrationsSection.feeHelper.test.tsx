import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import React from 'react'
import { EventTeamRegistrationsSection } from './EventTeamRegistrationsSection'

const { eventTeamRegistrationsMock, authProviderMock, eventsMock, dexieMock, mockClear, mockType, mockClick } = vi.hoisted(function() {
  return {
    eventTeamRegistrationsMock: {
      upsertEventDivision: vi.fn().mockResolvedValue({}),
      fetchEventDivisions: vi.fn().mockResolvedValue([
        { id: 'div-1', event_id: 'test-event', division: 'male', team_cap: 16, entry_fee_ngn: 30000, min_players: 7, max_players: 10, coach_counts_toward_cap: true },
      ]),
      fetchMyEventTeamRegistrations: vi.fn().mockResolvedValue([
        { id: 'reg-1', event_id: 'test-event', division: 'male', team_name: 'Test Team', delegate_user_id: 'user-1', amount_ngn: null, payment_status: 'pending', captain_email: '', captain_phone: '', is_delegate: true, members: [], min_players: 7, max_players: 10, coach_counts_toward_cap: true, player_count: 0, coach_filled: false, meets_min_players: true },
      ]),
      fetchOrganizerTeamRegistrations: vi.fn().mockResolvedValue([]),
      formatTeamRegError: vi.fn(function(e) { return e?.message ?? String(e); }),
      isMigrationMissingError: vi.fn(function() { return false; }),
      buildTeamInviteUrl: vi.fn(),
      createEventTeamRegistration: vi.fn().mockResolvedValue({}),
      checkTeamCheckoutEligibility: vi.fn().mockResolvedValue({ eligible: true, block_reason: null, amount_ngn: 30000, paid_count: 0, team_cap: 16 }),
      confirmTeamPaymentByOrganizer: vi.fn(),
      leaveTeamRoster: vi.fn(),
      regenerateTeamInviteToken: vi.fn(),
      removeTeamMember: vi.fn(),
      renameEventTeam: vi.fn(),
      changeEventTeamDivision: vi.fn(),
      saveTeamExceptionNote: vi.fn(),
    },
    authProviderMock: {
      AuthProvider: function(_a: { children: React.ReactNode }) { var children = _a.children; return React.createElement('div', { 'data-testid': 'auth-provider' }, children); },
      useAuth: function() { return { session: null, user: { email: 'test@test.com', id: 'user-1' } }; },
    },
    eventsMock: {
      formatNaira: function(n: number) { return '\u20a6' + n.toLocaleString(); },
      startTeamRegistrationCheckout: vi.fn(),
    },
    dexieMock: {
      db: { events: { add: vi.fn(), get: vi.fn() }, transaction: vi.fn() },
      createEventLocal: vi.fn(),
    },
    mockClear: vi.fn(async (_element: HTMLElement) => { return undefined; }),
    mockType: vi.fn(async (_element: HTMLElement, _text: string) => { return undefined; }),
    mockClick: vi.fn(async (_element: HTMLElement) => { return undefined; }),
  };
})

vi.mock('../lib/eventTeamRegistrations', function() { return eventTeamRegistrationsMock; });
vi.mock('../lib/supabase', function() { return { isSupabaseConfigured: true }; });
vi.mock('../auth/AuthProvider', function() { return authProviderMock; });
vi.mock('../lib/events', function() { return eventsMock; });
vi.mock('../db/dexie', function() { return dexieMock; })

vi.mock('@testing-library/user-event', function() {
  return {
    userEvent: {
      setup: vi.fn().mockReturnValue({
        clear: mockClear,
        type: mockType,
        click: mockClick,
      }),
      clear: mockClear,
      type: mockType,
      click: mockClick,
    },
  };
})

describe('EventTeamRegistrationsSection fee helper text', function() {
  const renderWithAuth = function(props?: Record<string, unknown>) {
    if (props === void 0) props = {};
    return render(
      React.createElement('div', { 'data-testid': 'auth-provider' },
        React.createElement(EventTeamRegistrationsSection, {
          eventId: 'test-event',
          eventDate: '2027-01-15T08:00:00.000Z',
          eventStatus: 'open',
          defaultEntryFeeNgn: 30000,
          currentUserId: 'user-1',
          canManageEvent: true
        })
      )
    );
  };

  it('renders fee helper text: "Leave blank to keep current fee. Enter 0 for free."', function() {
    renderWithAuth();
    expect(screen.getByText('Leave blank to keep current fee. Enter 0 for free.')).toBeInTheDocument();
  });

  it('shows helper text when fee input is empty', async function() {
    renderWithAuth();
    await userEvent.clear(screen.getByPlaceholderText('Fee (NGN, empty clears)'));
    expect(screen.getByText('Leave blank to keep current fee. Enter 0 for free.')).toBeInTheDocument();
  });

  it('shows helper text when fee input has a value', async function() {
    renderWithAuth();
    await userEvent.type(screen.getByPlaceholderText('Fee (NGN, empty clears)'), '15000');
    expect(screen.getByText('Leave blank to keep current fee. Enter 0 for free.')).toBeInTheDocument();
  });
});

describe('EventTeamRegistrationsSection team checkout button', function() {
  const renderWithTeam = function(props?: Record<string, unknown>) {
    if (props === void 0) props = {};
    return render(
      React.createElement('div', { 'data-testid': 'auth-provider' },
        React.createElement(EventTeamRegistrationsSection, {
          eventId: 'test-event',
          eventDate: '2027-01-15T08:00:00.000Z',
          eventStatus: 'open',
          defaultEntryFeeNgn: 30000,
          currentUserId: 'user-1',
          canManageEvent: false
        })
      )
    );
  };

  it('enables checkout button when amount_ngn is null (fee determined at checkout)', async function() {
    renderWithTeam();
    // The team has amount_ngn: null, payment_status: 'pending', is_delegate: true
    // Button should NOT be disabled - it should show "Pay with Paystack"
    const button = await screen.findByRole('button', { name: /pay with paystack/i });
    expect(button).not.toBeDisabled();
  });

  it('shows "(fee determined at checkout)" text when amount_ngn is null', async function() {
    renderWithTeam();
    expect(await screen.findByText(/fee determined at checkout/i)).toBeInTheDocument();
  });
});