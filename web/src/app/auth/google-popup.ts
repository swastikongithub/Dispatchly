/** Just the part of Google Identity Services used here: the code client. */
interface CodeClient {
  requestCode(): void;
}

interface GoogleIdentity {
  accounts: {
    oauth2: {
      initCodeClient(config: {
        client_id: string;
        scope: string;
        ux_mode: 'popup';
        callback: (response: { code?: string; error?: string }) => void;
        error_callback?: (error: { type: string }) => void;
      }): CodeClient;
    };
  };
}

const SCRIPT = 'https://accounts.google.com/gsi/client';
let script: Promise<GoogleIdentity> | undefined;

function load(): Promise<GoogleIdentity> {
  script ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = SCRIPT;
    tag.async = true;
    tag.onload = () => {
      const google = (window as { google?: GoogleIdentity }).google;
      if (google) resolve(google);
      else reject(new Error('Google Identity Services did not load.'));
    };
    tag.onerror = () => {
      script = undefined;
      tag.remove();
      reject(new Error('Google Identity Services did not load.'));
    };
    document.head.append(tag);
  });
  return script;
}

/**
 * Google's sign-in popup. It gives a one-time code that the API exchanges for the account
 * (`POST /auth/google`). The popup has to open straight from the click or the browser blocks it,
 * so `prepare` loads Google's script and makes the client ahead of time.
 */
export class GooglePopup {
  private client?: CodeClient;
  private pending?: { resolve: (code: string | null) => void; reject: (error: Error) => void };

  async prepare(clientId: string): Promise<void> {
    const google = await load();
    this.client = google.accounts.oauth2.initCodeClient({
      client_id: clientId,
      scope: 'openid email profile',
      ux_mode: 'popup',
      callback: ({ code, error }) =>
        this.settle(code ?? (error === 'access_denied' ? null : new Error(error))),
      error_callback: ({ type }) => this.settle(type === 'popup_closed' ? null : new Error(type)),
    });
  }

  /** The code once the visitor picks an account; null if they close the popup or say no. */
  open(): Promise<string | null> {
    const client = this.client;
    if (!client) return Promise.reject(new Error('Google sign-in is not ready.'));
    // A popup left open from before has nothing more to say.
    this.settle(null);
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      client.requestCode();
    });
  }

  private settle(result: string | null | Error): void {
    const pending = this.pending;
    this.pending = undefined;
    if (result instanceof Error) pending?.reject(result);
    else pending?.resolve(result);
  }
}
