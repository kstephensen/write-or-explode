/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Google Picker API key (browser key). Set in .env.local or as a build variable; never committed. */
  readonly VITE_GOOGLE_PICKER_API_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
