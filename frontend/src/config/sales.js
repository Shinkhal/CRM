/**
 * Public onboarding is sales-assisted. Set `VITE_SALES_EMAIL` to the inbox
 * that should receive workspace requests; the fallback keeps the local build
 * working without extra configuration.
 */
export const SALES_EMAIL = import.meta.env.VITE_SALES_EMAIL || 'sales@nexuscrm.app';

export const CONTACT_SALES_HREF = `mailto:${SALES_EMAIL}?subject=${encodeURIComponent(
  'Nexus CRM workspace request'
)}&body=${encodeURIComponent(
  'Hi Nexus team,\n\nWe would like to discuss a Nexus CRM workspace for our company.\n\nCompany:\nTeam size:\nWhat we want to solve:\n\nThanks!'
)}`;

export default { SALES_EMAIL, CONTACT_SALES_HREF };
