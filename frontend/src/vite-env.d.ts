/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SHOTSUTRA_MODEL_VERSION?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_GOOGLE_SIGN_IN_ENABLED?: string;
  readonly VITE_EMAIL_REGISTRATION_ENABLED?: string;
}
