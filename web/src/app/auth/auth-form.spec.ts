import { isPhone, serverError, validate } from './auth-form';

const filled = {
  name: 'Riya Kapoor',
  email: 'riya@example.com',
  phone: '',
  password: 'correct horse',
};

describe('validate', () => {
  it('passes a filled form in either mode', () => {
    expect(validate('signin', filled)).toEqual({});
    expect(validate('signup', filled)).toEqual({});
  });

  it('asks for a name only when signing up', () => {
    const form = { ...filled, name: '  ' };
    expect(validate('signin', form)).toEqual({});
    expect(validate('signup', form)).toEqual({ name: 'Enter your name.' });
  });

  it('asks for an email address, then for a whole one', () => {
    expect(validate('signin', { ...filled, email: '' }).email).toBe('Enter your email address.');
    expect(validate('signin', { ...filled, email: 'riya@example' }).email).toBe(
      'Enter an email address like name@example.com.',
    );
    expect(validate('signin', { ...filled, email: ' riya@example.com ' })).toEqual({});
  });

  it('leaves the phone number optional, but checks one that is given', () => {
    for (const phone of ['98100 12345', '+91 98100 12345', '+91-98100-12345', '(981) 001-2345']) {
      expect(validate('signup', { ...filled, phone })).toEqual({});
    }
    for (const phone of ['98100', '+44 20 7946 0000', 'call me']) {
      expect(validate('signup', { ...filled, phone })).toEqual({
        phone: 'Enter a 10-digit mobile number.',
      });
    }
    expect(validate('signin', { ...filled, phone: '98100' })).toEqual({});
  });

  it('holds new passwords to 8 characters, but not ones already set', () => {
    const short = { ...filled, password: 'short' };
    expect(validate('signin', short)).toEqual({});
    expect(validate('signup', short)).toEqual({ password: 'Use at least 8 characters.' });
    expect(validate('signin', { ...filled, password: '' }).password).toBe('Enter your password.');
    expect(validate('signup', { ...filled, password: '' }).password).toBe('Choose a password.');
  });

  it('says what the server meant, and anything else is the connection', () => {
    expect(serverError('wrong_credentials')).toBe('That email and password don’t match.');
    expect(serverError('email_taken')).toBe(
      'There’s already an account with this email. Sign in instead.',
    );
    expect(serverError(undefined)).toBe('Couldn’t reach the server. Try again in a moment.');
  });
});

describe('isPhone', () => {
  it('takes ten digits, with or without +91, spaces, dashes and brackets', () => {
    expect(isPhone('98765 43210')).toBe(true);
    expect(isPhone('+91 (98765) 43-210')).toBe(true);
    expect(isPhone('9876543')).toBe(false);
    expect(isPhone('')).toBe(false);
  });
});
