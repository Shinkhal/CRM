/**
 * Creates or promotes a platform (super) administrator.
 *
 * Usage:
 *   npm run seed:platform-admin -- admin@example.com 'A-strong-password' 'Admin Name'
 *
 * The account is deliberately not attached to a tenant. It can only reach the
 * platform console at /platform, where it provisions and supports workspaces.
 */
import mongoose from 'mongoose';
import User from '../models/User.js';
import connectDB from '../config/db.js';
import { hashPassword } from '../utils/authSecurity.js';
import { assertEmail, assertString } from '../utils/validation.js';
import { logger } from '../utils/logger.js';

const [rawEmail, rawPassword, rawName] =
  process.argv.slice(2).length > 0
    ? process.argv.slice(2)
    : [
        process.env.PLATFORM_ADMIN_EMAIL,
        process.env.PLATFORM_ADMIN_PASSWORD,
        process.env.PLATFORM_ADMIN_NAME,
      ];

const run = async () => {
  const email = assertEmail(rawEmail, 'email');
  const password = assertString(rawPassword, 'password', { min: 8, max: 200 }) as string;
  const name = assertString(rawName, 'name', { optional: true, max: 120 });

  await connectDB();

  const existing = await User.findOne({ email });
  const passwordHash = await hashPassword(password);

  if (existing) {
    existing.isPlatformAdmin = true;
    existing.status = 'active';
    existing.password = passwordHash;
    if (name) existing.name = name;
    await existing.save();
    logger.info('Existing user promoted to platform administrator', {
      userId: existing._id,
      email,
      service: 'platformAdminScript',
    });
  } else {
    const user = new User({
      name: name || 'Platform Admin',
      email,
      password: passwordHash,
      role: 'admin',
      status: 'active',
      isEmailVerified: true,
      isPlatformAdmin: true,
    });
    await user.save();
    logger.info('Platform administrator created', {
      userId: user._id,
      email,
      service: 'platformAdminScript',
    });
  }

  console.log(`Platform administrator ready: ${email}`);
  console.log('Sign in at /login and you will be routed to /platform.');
};

run()
  .catch((error) => {
    console.error(
      'Failed to create the platform administrator:',
      error instanceof Error ? error.message : error
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
