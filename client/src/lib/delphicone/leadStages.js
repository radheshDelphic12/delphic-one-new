// The Delphic One lead pipeline, in order, and the kinds of work that can be logged on a lead. Labels match the server (delphicone.service.js).
// `won` is shown as "Active" (the lead became a customer) and `lost` as "Not active".
export const LEAD_STAGE = {
  new: ['gray', 'New'],
  contacted: ['blue', 'Contacted'],
  first_meeting: ['blue', '1st meeting'],
  second_meeting: ['blue', '2nd meeting'],
  follow_up: ['amber', 'Follow-up'],
  demo: ['purple', 'Demo'],
  trial: ['amber', 'Trial'],
  won: ['green', 'Active'],
  lost: ['red', 'Not active'],
};
export const stageLabel = (s) => LEAD_STAGE[s]?.[1] || s;

export const ACTIVITY_KIND = {
  note: 'Note',
  call: 'Call',
  meeting: 'Meeting',
  follow_up: 'Follow-up',
  demo: 'Demo',
  trial: 'Trial',
  email: 'Email',
  stage: 'Stage change',
  assign: 'Assigned',
};
// kinds that can be planned for later instead of already done
export const PLANNABLE = ['meeting', 'demo', 'call', 'follow_up'];
// the stage a kind of work usually moves the lead to (offered as the default, never forced)
export const KIND_STAGE = { meeting: 'first_meeting', follow_up: 'follow_up', demo: 'demo', trial: 'trial' };
