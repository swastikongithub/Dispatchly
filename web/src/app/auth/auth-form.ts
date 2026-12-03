export type AuthMode = 'signin' | 'signup';

export interface AuthForm {
  name: string;
  email: string;
  /** Optional when signing up; a customer needs one before they can order. */
  phone: string;
  password: string;
}

export type AuthErrors = Partial<Record<keyof AuthForm, string>>;

/** The shortest password a new account takes. */
export const MIN_PASSWORD = 8;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** An Indian mobile number, with or without +91, once spaces, dashes and brackets are dropped. */
const PHONE = /^(\+91)?\d{10}$/;

/** What's wrong with the form, field by field, in the order they're shown; empty when it can go. */
export function validate(mode: AuthMode, form: AuthForm): AuthErrors {
  const errors: AuthErrors = {};
  if (mode === 'signup' && !form.name.trim()) errors.name = 'Enter your name.';
  const email = form.email.trim();
  if (!email) errors.email = 'Enter your email address.';
  else if (!EMAIL.test(email)) errors.email = 'Enter an email address like name@example.com.';
  if (mode === 'signup' && form.phone.trim() && !isPhone(form.phone)) {
    errors.phone = 'Enter a 10-digit mobile number.';
  }
  if (!form.password) {
    errors.password = mode === 'signup' ? 'Choose a password.' : 'Enter your password.';
  } else if (mode === 'signup' && form.password.length < MIN_PASSWORD) {
    errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  }
  return errors;
}

/** Whether `value` is a mobile number the server takes. */
export function isPhone(value: string): boolean {
  return PHONE.test(value.replace(/[\s()-]/g, ''));
}

/** What to say when the server says no, by its problem `code`; anything else is a lost connection. */
export function serverError(code: string | null | undefined): string {
  switch (code) {
    case 'wrong_credentials':
      return 'That email and password don’t match.';
    case 'too_many_attempts':
      return 'Too many wrong passwords. Try again in a few minutes.';
    case 'email_taken':
      return 'There’s already an account with this email. Sign in instead.';
    case 'invalid_email':
      return 'Enter an email address like name@example.com.';
    case 'weak_password':
      return `Use at least ${MIN_PASSWORD} characters.`;
    case 'invalid_phone':
      return 'Enter a 10-digit mobile number.';
    case 'google_email_unverified':
      return 'Verify your email with Google first, or sign up with your email.';
    case 'google_failed':
      return 'Google sign-in didn’t go through. Try again.';
    default:
      return 'Couldn’t reach the server. Try again in a moment.';
  }
}
