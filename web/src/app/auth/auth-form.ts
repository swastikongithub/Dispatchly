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
  const phone = form.phone.replace(/[\s()-]/g, '');
  if (mode === 'signup' && phone && !PHONE.test(phone)) {
    errors.phone = 'Enter a 10-digit mobile number.';
  }
  if (!form.password) {
    errors.password = mode === 'signup' ? 'Choose a password.' : 'Enter your password.';
  } else if (mode === 'signup' && form.password.length < MIN_PASSWORD) {
    errors.password = `Use at least ${MIN_PASSWORD} characters.`;
  }
  return errors;
}
