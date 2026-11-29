import { env } from '../config/env.js';

/**
 * A platform administrator is not a tenant role. It is a separate capability
 * that grants access to the platform console (tenant provisioning, suspension
 * and support tooling).
 *
 * The flag lives on the user document. `PLATFORM_ADMIN_EMAILS` is an
 * additional allow list so the first administrator can be bootstrapped
 * without a database edit.
 */
export const platformAdminEmails = new Set(
  env.PLATFORM_ADMIN_EMAILS.split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);

export const isPlatformAdminUser = (user: {
  email?: string | null;
  isPlatformAdmin?: boolean | null;
}): boolean => {
  if (user.isPlatformAdmin === true) return true;
  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  return Boolean(email) && platformAdminEmails.has(email);
};

export default isPlatformAdminUser;
