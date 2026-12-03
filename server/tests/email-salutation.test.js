/** The optional greeting of app emails (lib/email/salutation): standard, none, or the sender's own. Pure function, no database. */
const { applySalutation } = require('../src/lib/email/salutation');

const text = 'Dear Priya,\n\nPlease find attached the invoice.\n\nRegards,\nAsha';

test('absent keeps the standard greeting; empty removes it with the blank line under it; text replaces it on one line', () => {
  expect(applySalutation(text, undefined)).toBe(text);
  expect(applySalutation(text, null)).toBe(text);
  expect(applySalutation(text, '')).toBe('Please find attached the invoice.\n\nRegards,\nAsha');
  expect(applySalutation(text, '   ')).toBe('Please find attached the invoice.\n\nRegards,\nAsha');
  expect(applySalutation(text, '  Hi team,  ')).toBe('Hi team,\n\nPlease find attached the invoice.\n\nRegards,\nAsha');
  expect(applySalutation(text, 'Hi\r\nteam,')).toBe('Hi team,\n\nPlease find attached the invoice.\n\nRegards,\nAsha');
  expect(applySalutation('Hello,\nBody', '')).toBe('Body');
});
