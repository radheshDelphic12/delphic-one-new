export const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
export const select = 'rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
export const message = (err) => err.response?.data?.error?.message || err.response?.data?.message || 'Something went wrong. Please try again.';
export const day = (v) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
export const when = (v) => new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const today = () => new Date().toLocaleDateString('en-CA');
export const KIND = { company: 'Company login', client: "Client's platform" };
export const LEVEL = { view: 'Can view', edit: 'Can view and edit' };

// 20 characters from letters, numbers and symbols, without the look-alikes (0 O 1 l I)
const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+?';
export function generatePassword(length = 20) {
  const limit = 256 - (256 % ALPHABET.length); // bytes above this would favour some characters
  let out = '';
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && out.length < length) out += ALPHABET[byte % ALPHABET.length];
    }
  }
  return out;
}
