// The `doc` address parameter has two meanings: the open tab of People > Documents (doc=sign), and the document an email link opens
// (doc=<id>). Only an id is a document, and once it is opened the page stays on the Sign tab.
export const isRequestId = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || '');

export function withoutRequestId(current) {
  const next = new URLSearchParams(current);
  if (next.get('section') === 'documents') next.set('doc', 'sign');
  else next.delete('doc');
  return next;
}
