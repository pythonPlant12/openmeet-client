import type { Router } from 'vue-router';

export enum AuthState {
  CHECKING_SESSION = 'checkingSession',
  VALIDATING_SESSION = 'validatingSession',
  UNAUTHENTICATED = 'unauthenticated',
  AUTHENTICATING = 'authenticating',
  AUTHENTICATING_WITH_GOOGLE = 'authenticatingWithGoogle',
  AUTHENTICATION_FAILED = 'authenticationFailed',
  AUTHENTICATED = 'authenticated',
  REFRESHING_TOKEN = 'refreshingToken',
  LOGGING_OUT = 'loggingOut',
  REGISTERING = 'registering',
  REGISTRATION_FAILED = 'registrationFailed',
}

export enum AuthEventType {
  LOGIN = 'LOGIN',
  GOOGLE_LOGIN = 'GOOGLE_LOGIN',
  LOGOUT = 'LOGOUT',
  REFRESH_TOKEN = 'REFRESH_TOKEN',
  ACCESS_TOKEN_REFRESHED = 'ACCESS_TOKEN_REFRESHED',
  RETRY = 'RETRY',
  CHECK_SESSION = 'CHECK_SESSION',
  REGISTER = 'REGISTER',
  GO_TO_LOGIN = 'GO_TO_LOGIN',
  GO_TO_REGISTER = 'GO_TO_REGISTER',
  USER_UPDATED = 'USER_UPDATED',
}

export interface User {
  id: string;
  email: string;
  name: string;
  nickname: string;
  role: 'user' | 'admin';
  email_verified: boolean;
  has_password: boolean;
}

export interface AuthContext {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  error: string | null;
  router?: Router;
}

export type AuthEvents =
  | { type: AuthEventType.LOGIN; email: string; password: string }
  | { type: AuthEventType.GOOGLE_LOGIN; credential: string }
  | { type: AuthEventType.REGISTER; email: string; name: string; nickname: string; password: string }
  | { type: AuthEventType.LOGOUT }
  | { type: AuthEventType.REFRESH_TOKEN }
  | { type: AuthEventType.ACCESS_TOKEN_REFRESHED; accessToken: string }
  | { type: AuthEventType.RETRY }
  | { type: AuthEventType.CHECK_SESSION }
  | { type: AuthEventType.GO_TO_LOGIN }
  | { type: AuthEventType.GO_TO_REGISTER }
  | { type: AuthEventType.USER_UPDATED; user: User };

export interface AuthInput {
  initialAccessToken?: string | null;
  initialRefreshToken?: string | null;
  router?: Router;
}
