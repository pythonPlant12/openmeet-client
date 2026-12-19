import { i18n } from '@/i18n';
import { API_BASE_URL } from '@/services/api-base-url';

export interface User {
  id: string;
  email: string;
  name: string;
  nickname: string;
  role: 'user' | 'admin';
  email_verified: boolean;
  /** False for an account that signs in only through Google, until it sets a password. */
  has_password: boolean;
}

export interface AuthResponse {
  user: User;
  access_token: string;
  refresh_token: string;
}

export interface TokenResponse {
  access_token: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  name: string;
  nickname: string;
  password: string;
}

class AuthApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = 'AuthApiError';
  }
}

// Status codes map to translated messages. An endpoint can override the default for a status whose
// meaning differs there, such as 401 on Google sign-in.
type ErrorKeys = Partial<Record<number, string>>;

const DEFAULT_ERROR_KEYS: ErrorKeys = {
  400: 'errors.invalidRequest',
  401: 'errors.unauthorized',
  403: 'errors.forbidden',
  409: 'errors.accountExists',
  429: 'errors.tooManyRequests',
};

async function checkResponse(response: Response, errorKeys: ErrorKeys = {}): Promise<void> {
  if (response.ok) return;
  const key =
    errorKeys[response.status] ??
    (response.status >= 500 ? 'errors.serviceUnavailable' : DEFAULT_ERROR_KEYS[response.status]);
  const message = key ? i18n.global.t(key) : i18n.global.t('errors.requestFailed', { status: response.status });
  throw new AuthApiError(message, response.status);
}

async function handleResponse<T>(response: Response, errorKeys?: ErrorKeys): Promise<T> {
  await checkResponse(response, errorKeys);
  return response.json();
}

function postJson(path: string, body: unknown, accessToken?: string): Promise<Response> {
  return fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

export const authApi = {
  async login(credentials: LoginRequest): Promise<AuthResponse> {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    return handleResponse<AuthResponse>(response);
  },

  async register(data: RegisterRequest): Promise<AuthResponse> {
    const response = await fetch(`${API_BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return handleResponse<AuthResponse>(response);
  },

  /** Signs in or signs up with the ID token from Google Identity Services. */
  async googleSignIn(credential: string): Promise<AuthResponse> {
    const response = await postJson('/auth/google', { credential });
    return handleResponse<AuthResponse>(response, {
      401: 'errors.googleSignInFailed',
      403: 'errors.googleEmailUnverified',
      409: 'errors.googleAccountConflict',
      503: 'errors.googleUnavailable',
    });
  },

  async verifyEmail(token: string): Promise<void> {
    await checkResponse(await postJson('/auth/email/verify', { token }), { 400: 'errors.invalidEmailLink' });
  },

  async resendVerificationEmail(accessToken: string): Promise<void> {
    await checkResponse(await postJson('/auth/email/verification', {}, accessToken), {
      409: 'errors.emailAlreadyVerified',
      429: 'errors.emailRateLimited',
    });
  },

  /** Always succeeds for a well-formed email, whether or not an account exists. */
  async forgotPassword(email: string): Promise<void> {
    await checkResponse(await postJson('/auth/password/forgot', { email }));
  },

  async resetPassword(token: string, password: string): Promise<void> {
    await checkResponse(await postJson('/auth/password/reset', { token, password }), {
      400: 'errors.invalidResetLink',
    });
  },

  async refresh(refreshToken: string): Promise<TokenResponse> {
    const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
    return handleResponse<TokenResponse>(response);
  },

  async logout(refreshToken: string): Promise<void> {
    await fetch(`${API_BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  },

  async me(accessToken: string | null, refreshToken?: string): Promise<User & { newAccessToken?: string }> {
    let token = accessToken;
    let newAccessToken: string | undefined;

    if (!token && refreshToken) {
      newAccessToken = (await this.refresh(refreshToken)).access_token;
      token = newAccessToken;
    }

    let response = await fetch(`${API_BASE_URL}/auth/me`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });

    // If 401 and we have refresh token, try to refresh and retry
    if (response.status === 401 && refreshToken && !newAccessToken) {
      const refreshResult = await this.refresh(refreshToken).catch(() => null);
      if (refreshResult) {
        newAccessToken = refreshResult.access_token;
        response = await fetch(`${API_BASE_URL}/auth/me`, {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${newAccessToken}`,
          },
        });
      }
    }

    const user = await handleResponse<User>(response);
    return newAccessToken ? { ...user, newAccessToken } : user;
  },
};
