import {
  loadChaniSession,
  saveChaniSession,
  clearChaniSession,
  purgeExpiredChaniSessions,
} from './chaniStorage';

describe('CHANI Temporary 24-Hour Session Storage', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  test('stores minimal continuity state and isolates sessions across admins', () => {
    saveChaniSession('adminA', {
      messages: [{ id: '1', role: 'user', text: 'Show employee 1024', timestamp: new Date().toISOString() }],
      turnContext: { lastFacultyEmpId: '1024', lastFacultyName: 'Dr. Ramesh' },
    });

    expect(loadChaniSession('adminA')?.messages).toHaveLength(1);
    // Loading adminB automatically purges cross-admin session data
    expect(loadChaniSession('adminB')).toBeNull();
    expect(sessionStorage.getItem('fwms_chani_session_v1_adminA')).toBeNull();
  });

  test('automatically expires and purges conversations older than 24 hours', () => {
    const expiredTs = Date.now() - 25 * 60 * 60 * 1000;
    sessionStorage.setItem(
      'fwms_chani_session_v1_adminA',
      JSON.stringify({
        ownerEmpId: 'adminA',
        createdAt: expiredTs,
        expiresAt: expiredTs + 24 * 60 * 60 * 1000,
        messages: [{ id: '1', role: 'user', text: 'Old query' }],
        turnContext: {},
      })
    );

    expect(purgeExpiredChaniSessions('adminA')).toBe(true);
    expect(loadChaniSession('adminA')).toBeNull();
  });

  test('clears conversation explicitly on logout or manual clear', () => {
    saveChaniSession('adminA', {
      messages: [{ id: '1', role: 'user', text: 'Hello CHANI' }],
      turnContext: {},
    });
    clearChaniSession('adminA');
    expect(loadChaniSession('adminA')).toBeNull();
  });
});
