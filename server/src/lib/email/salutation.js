// The greeting at the top of a mail sent from the app ("Dear Priya,", "Hello,"). It is optional for every email the person writes
// from a dialog (email invoice, payment reminder, share profile, timesheet to the client, letter sign & send, requirements to vendors,
// F&F documents): the dialog offers "Start with a greeting", ticked, with the standard greeting ready to edit.
//   salutation undefined / null  the standard greeting (as built for the recipients)
//   salutation ''                no greeting: the mail starts with its first line of text
//   salutation 'Hi team,'        that greeting instead of the standard one
const MAX_SALUTATION = 200;

/** The mail text with the chosen greeting. The standard greeting is always the first line of the text, followed by a blank line. */
function applySalutation(text, salutation) {
  if (salutation === undefined || salutation === null) return text;
  const lines = String(text).split('\n');
  const own = String(salutation).replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, MAX_SALUTATION);
  if (own) return [own, ...lines.slice(1)].join('\n');
  return lines.slice(lines[1] === '' ? 2 : 1).join('\n');
}

module.exports = { applySalutation, MAX_SALUTATION };
