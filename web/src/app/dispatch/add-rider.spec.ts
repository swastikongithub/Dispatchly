import { riderErrors, type NewRider } from './add-rider';

const rider: NewRider = {
  name: 'Asha Verma',
  email: 'asha@example.com',
  phone: '98765 43210',
  vehicle: 'Honda Activa',
  plate: 'DL 3S AB 1234',
  password: 'a long password',
};

describe('riderErrors', () => {
  it('passes a rider with every field filled in', () => {
    expect(riderErrors(rider)).toEqual({});
  });

  it('asks for every field, since a rider needs all of them to ride', () => {
    const empty = { name: ' ', email: '', phone: '', vehicle: '', plate: ' ', password: '' };
    expect(Object.keys(riderErrors(empty))).toEqual([
      'name',
      'email',
      'phone',
      'vehicle',
      'plate',
      'password',
    ]);
  });

  it('says what’s wrong with an email, phone or password the server would refuse', () => {
    expect(riderErrors({ ...rider, email: 'asha@', phone: '12345', password: 'short' })).toEqual({
      email: 'Enter an email address like name@example.com.',
      phone: 'Enter a 10-digit mobile number.',
      password: 'Use at least 8 characters.',
    });
  });
});
