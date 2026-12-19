import { afterEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../auth-api';

describe('authApi.me', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes before loading the session when access token is missing', async () => {
    const user = {
      id: 'user-id',
      email: 'test@example.com',
      name: 'Test User',
      nickname: 'test',
      role: 'user',
    } as const;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: 'fresh-token' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(user), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(authApi.me(null, 'refresh-token')).resolves.toEqual({ ...user, newAccessToken: 'fresh-token' });
    expect(fetchMock.mock.calls[0]).toEqual([
      'http://localhost:8081/auth/refresh',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ refresh_token: 'refresh-token' }) }),
    ]);
    expect(fetchMock.mock.calls[1]).toEqual([
      'http://localhost:8081/auth/me',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer fresh-token' }) }),
    ]);
  });

  it('does not request the session when refresh token validation fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('Invalid refresh token', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(authApi.me(null, 'invalid-refresh-token')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('authApi account emails and Google sign-in', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts the Google credential and returns the session', async () => {
    const session = { user: { id: 'u' }, access_token: 'a', refresh_token: 'r' };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(session), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(authApi.googleSignIn('google-id-token')).resolves.toEqual(session);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8081/auth/google',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ credential: 'google-id-token' }) }),
    );
  });

  it('explains a rejected Google credential without blaming the password', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Invalid Google sign-in', { status: 401 })));

    await expect(authApi.googleSignIn('bad')).rejects.toMatchObject({
      status: 401,
      message: 'Google sign-in failed. Please try again.',
    });
  });

  it('accepts empty 204 answers from the email endpoints', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(authApi.verifyEmail('token')).resolves.toBeUndefined();
    await expect(authApi.forgotPassword('ada@example.com')).resolves.toBeUndefined();
    await expect(authApi.resetPassword('token', 'new-password')).resolves.toBeUndefined();
    await expect(authApi.resendVerificationEmail('access')).resolves.toBeUndefined();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:8081/auth/email/verify',
      'http://localhost:8081/auth/password/forgot',
      'http://localhost:8081/auth/password/reset',
      'http://localhost:8081/auth/email/verification',
    ]);
    expect(fetchMock.mock.calls[3][1].headers).toMatchObject({ Authorization: 'Bearer access' });
  });

  it('maps an expired reset link and a rate-limited resend to their own messages', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response('expired', { status: 400 }))
        .mockResolvedValueOnce(new Response('wait', { status: 429 })),
    );

    await expect(authApi.resetPassword('old', 'new-password')).rejects.toMatchObject({
      status: 400,
      message: 'This reset link is invalid or has expired. Request a new one.',
    });
    await expect(authApi.resendVerificationEmail('access')).rejects.toMatchObject({
      status: 429,
      message: 'Wait a minute before asking for another email.',
    });
  });
});
