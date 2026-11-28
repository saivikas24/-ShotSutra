import type { AccountData } from './accountData';

export interface AuthUser {
  id: string;
  email?: string;
  displayName?: string;
}

export interface AuthClient {
  data: AccountData;
  inferenceBearer(owner: string): Promise<string>;
  getUser(): Promise<AuthUser | null>;
  subscribe(onUser: (user: AuthUser | null, callbackVerified: boolean) => void, onRecovery: () => void): () => void;
  signIn(email: string, password: string): Promise<void>;
  register(email: string, password: string, displayName: string): Promise<void>;
  verifyOtp(email: string, token: string, purpose: 'signup' | 'recovery'): Promise<void>;
  resendConfirmation(email: string): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  updatePassword(password: string): Promise<void>;
  changePassword(currentPassword: string, password: string, userId: string, email: string): Promise<void>;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
}

